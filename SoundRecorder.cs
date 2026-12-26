using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace TypoZen
{
    /// <summary>
    /// Recording for a voice clone: what the PC is playing (WASAPI loopback), and the commands for
    /// the microphone (MCI).
    /// </summary>
    internal static class SoundRecorder
    {
        [ComImport]
        [Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
        private class MMDeviceEnumeratorComObject { }

        [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDeviceEnumerator
        {
            int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
            int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
        }

        [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDevice
        {
            int Activate(ref Guid id, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object interfacePointer);
        }

        [Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioClient
        {
            int Initialize(int shareMode, int streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, ref Guid audioSessionGuid);
            int GetBufferSize(out uint bufferSize);
            int GetStreamLatency(out long hnsLatency);
            int GetCurrentPadding(out uint currentPadding);
            int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr closestMatch);
            int GetMixFormat(out IntPtr deviceFormatPointer);
            int GetDevicePeriod(out long defaultDevicePeriod, out long minimumDevicePeriod);
            int Start();
            int Stop();
            int Reset();
            int SetEventHandle(IntPtr eventHandle);
            int GetService(ref Guid interfaceId, [MarshalAs(UnmanagedType.IUnknown)] out object interfacePointer);
        }

        [Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioCaptureClient
        {
            int GetBuffer(out IntPtr dataPointer, out uint numFramesToRead, out int bufferFlags, out ulong devicePosition, out ulong qpcPosition);
            int ReleaseBuffer(uint numFramesRead);
            int GetNextPacketSize(out uint numFramesInNextPacket);
        }

        internal static class WasapiLoopbackRecorder
        {
            private static volatile bool _running;
            private static Thread _worker;
            private static MemoryStream _stream;
            private static int _sampleRate = 48000;
            private static float _maxPeak = 0f;
            private static readonly object _lock = new object();

            public static bool Start()
            {
                Stop();
                lock (_lock)
                {
                    _maxPeak = 0f;
                    _stream = new MemoryStream();
                    _running = true;

                    var initEvent = new ManualResetEventSlim(false);
                    bool initSuccess = false;

                    _worker = new Thread(() =>
                    {
                        IAudioClient client = null;
                        try
                        {
                            var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
                            IMMDevice device;
                            int hr = enumerator.GetDefaultAudioEndpoint(0, 1, out device);
                            if (hr != 0 || device == null)
                            {
                                initEvent.Set();
                                return;
                            }

                            Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
                            object clientObj;
                            device.Activate(ref IID_IAudioClient, 1, IntPtr.Zero, out clientObj);
                            client = (IAudioClient)clientObj;

                            IntPtr pFormat;
                            client.GetMixFormat(out pFormat);
                            short channels = Marshal.ReadInt16(pFormat, 2);
                            _sampleRate = Marshal.ReadInt32(pFormat, 4);
                            short bitsPerSample = Marshal.ReadInt16(pFormat, 14);

                            Guid emptyGuid = Guid.Empty;
                            // AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000
                            hr = client.Initialize(0, 0x00020000, 10000000, 0, pFormat, ref emptyGuid);
                            if (hr != 0)
                            {
                                initEvent.Set();
                                return;
                            }

                            Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
                            object captureObj;
                            client.GetService(ref IID_IAudioCaptureClient, out captureObj);
                            var capture = (IAudioCaptureClient)captureObj;

                            client.Start();
                            initSuccess = true;
                            initEvent.Set();

                            while (_running)
                            {
                                uint packetSize;
                                capture.GetNextPacketSize(out packetSize);
                                while (packetSize > 0 && _running)
                                {
                                    IntPtr pData;
                                    uint numFrames;
                                    int flags;
                                    ulong devPos, qpcPos;
                                    capture.GetBuffer(out pData, out numFrames, out flags, out devPos, out qpcPos);
                                    if (numFrames > 0)
                                    {
                                        lock (_lock)
                                        {
                                            if (_stream != null)
                                            {
                                                if ((flags & 1) != 0)
                                                {
                                                    byte[] silent = new byte[numFrames * 2];
                                                    _stream.Write(silent, 0, silent.Length);
                                                }
                                                else
                                                {
                                                    for (int i = 0; i < numFrames; i++)
                                                    {
                                                        float sum = 0f;
                                                        if (bitsPerSample == 32)
                                                        {
                                                            for (int c = 0; c < channels; c++)
                                                            {
                                                                float val = (float)Marshal.PtrToStructure(new IntPtr(pData.ToInt64() + (i * channels + c) * 4), typeof(float));
                                                                if (c == 0 || c == 1 || c == 2) sum += val;
                                                            }
                                                        }
                                                        else if (bitsPerSample == 16)
                                                        {
                                                            for (int c = 0; c < channels; c++)
                                                            {
                                                                short val = Marshal.ReadInt16(new IntPtr(pData.ToInt64() + (i * channels + c) * 2));
                                                                if (c == 0 || c == 1 || c == 2) sum += (float)val / 32768f;
                                                            }
                                                        }
                                                        float mono = Math.Max(-1.0f, Math.Min(1.0f, sum / (channels >= 3 ? 3f : 2f)));
                                                        float abs = Math.Abs(mono);
                                                        if (abs > _maxPeak) _maxPeak = abs;
                                                        short pcm = (short)(mono * 32767f);
                                                        _stream.WriteByte((byte)(pcm & 0xFF));
                                                        _stream.WriteByte((byte)((pcm >> 8) & 0xFF));
                                                    }
                                                }
                                            }
                                        }
                                        capture.ReleaseBuffer(numFrames);
                                    }
                                    capture.GetNextPacketSize(out packetSize);
                                }
                                Thread.Sleep(5);
                            }
                        }
                        catch (Exception fault)
                        {
                            Fault.Report(fault);
                            initEvent.Set();
                        }
                        finally
                        {
                            if (client != null) { try { client.Stop(); } catch (Exception fault) { Fault.Report(fault); } }
                        }
                    }) { IsBackground = true };

                    _worker.Start();
                    initEvent.Wait(2000);
                    if (!initSuccess)
                    {
                        Stop();
                        return false;
                    }
                    return true;
                }
            }

            public static bool StopAndSave(string outWavPath, out bool hasAudio)
            {
                hasAudio = false;
                _running = false;
                if (_worker != null)
                {
                    _worker.Join(600);
                    _worker = null;
                }

                lock (_lock)
                {
                    if (_stream == null) return false;
                    try
                    {
                        byte[] bytes = _stream.ToArray();
                        _stream.Dispose();
                        _stream = null;

                        if (bytes.Length == 0) return false;
                        hasAudio = WavFile.Boost(bytes, 0, bytes.Length);
                        WavFile.Write(outWavPath, bytes, _sampleRate, 1, 16);
                        return true;
                    }
                    catch (Exception fault)
                    {
                        Fault.Report(fault);
                        return false;
                    }
                }
            }

            public static void Stop()
            {
                _running = false;
                if (_worker != null)
                {
                    _worker.Join(300);
                    _worker = null;
                }
                lock (_lock)
                {
                    if (_stream != null)
                    {
                        try { _stream.Dispose(); } catch (Exception fine) { Fault.Expected("it may have ended already", fine); }
                        _stream = null;
                    }
                }
            }
        }

        [DllImport("winmm.dll", EntryPoint = "mciSendStringA", ExactSpelling = true, CharSet = CharSet.Ansi)]
        internal static extern int mciSendString(string command, System.Text.StringBuilder buffer, int bufferSize, IntPtr hwndCallback);

        /// <summary>
        /// 16-bit, 44.1 kHz, mono. The wave mapper's own default is 8-bit, 11 kHz, which is
        /// what a microphone take was on 2026-10-11. 48 kHz is not in that mapper's set.
        /// One command, so a refused rate cannot leave the device half-configured.
        /// </summary>
        internal const string MicFormatCommand =
            "set recsound bitspersample 16 channels 1 samplespersec 44100 alignment 2 bytespersec 88200";
    }
}
