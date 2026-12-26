using System;
using System.IO;

namespace TypoZen
{
    /// <summary>Wav files: what is in one, a stretch of one, writing one, and making a quiet one louder.</summary>
    internal static class WavFile
    {
        internal struct Layout
        {
            public int SampleRate;
            public int BlockAlign;
            public int DataOffset;
            public int DataBytes;
            public short Channels;
            public short Bits;
            public bool Pcm;
            public double Seconds
            {
                get { return BlockAlign > 0 && SampleRate > 0 ? (double)(DataBytes / BlockAlign) / SampleRate : 0; }
            }
        }

        /// <summary>PCM layout of a wav, including one whose data chunk is not at byte 44.</summary>
        public static bool Read(string path, out Layout layout)
        {
            layout = new Layout();
            try
            {
                using (var fs = File.OpenRead(path))
                using (var br = new BinaryReader(fs))
                {
                    if (fs.Length < 44) return false;
                    if (br.ReadUInt32() != 0x46464952) return false; // RIFF
                    br.ReadUInt32();
                    if (br.ReadUInt32() != 0x45564157) return false; // WAVE
                    bool haveFmt = false, haveData = false;
                    int rate = 0, align = 0, dataOffset = 0, dataBytes = 0, tag = 0;
                    short channels = 0, bits = 0;
                    while (fs.Position + 8 <= fs.Length)
                    {
                        uint id = br.ReadUInt32();
                        int size = br.ReadInt32();
                        if (size < 0 || fs.Position + size > fs.Length) break;
                        long next = fs.Position + size + (size & 1);
                        if (id == 0x20746d66 && size >= 16) // "fmt "
                        {
                            tag = br.ReadInt16();
                            channels = br.ReadInt16();
                            rate = br.ReadInt32();
                            br.ReadInt32();
                            align = br.ReadInt16();
                            bits = br.ReadInt16();
                            haveFmt = true;
                        }
                        else if (id == 0x61746164) // "data"
                        {
                            dataOffset = (int)fs.Position;
                            dataBytes = size;
                            haveData = true;
                        }
                        if (haveFmt && haveData) break;
                        fs.Position = next;
                    }
                    if (!haveFmt || !haveData || rate <= 0 || channels <= 0 || align <= 0) return false;
                    layout.SampleRate = rate;
                    layout.BlockAlign = align;
                    layout.DataOffset = dataOffset;
                    layout.DataBytes = dataBytes;
                    layout.Channels = channels;
                    layout.Bits = bits;
                    layout.Pcm = tag == 1;
                    return layout.Seconds > 0;
                }
            }
            catch (Exception fine) { Fault.Expected("the file need not be a WAV", fine); return false; }
        }

        /// <summary>A temporary 16-bit-or-other PCM wav of start..end seconds. Null when the file is not PCM.</summary>
        public static string Slice(string path, double startSec, double? endSec)
        {
            Layout w;
            if (!Read(path, out w) || !w.Pcm) return null;
            int frames = w.DataBytes / w.BlockAlign;
            int a = (int)Math.Round(Math.Max(0, startSec) * w.SampleRate);
            int b = endSec.HasValue ? (int)Math.Round(endSec.Value * w.SampleRate) : frames;
            if (a > frames) a = frames;
            if (b > frames) b = frames;
            if (b <= a) return null;
            int count = (b - a) * w.BlockAlign;
            byte[] samples = new byte[count];
            using (var fs = File.OpenRead(path))
            {
                fs.Position = w.DataOffset + (long)a * w.BlockAlign;
                int got = 0;
                while (got < count)
                {
                    int n = fs.Read(samples, got, count - got);
                    if (n <= 0) return null;
                    got += n;
                }
            }
            string tmp = Path.Combine(Path.GetTempPath(), "tzspan-" + Guid.NewGuid().ToString("N") + ".wav");
            Write(tmp, samples, w.SampleRate, w.Channels, w.Bits);
            return tmp;
        }

        /// <summary>PCM samples, with the header a wav has.</summary>
        public static void Write(string path, byte[] samples, int rate, short channels, short bits)
        {
            short align = (short)(channels * bits / 8);
            using (var bw = new BinaryWriter(File.Create(path)))
            {
                bw.Write(0x46464952);           // RIFF
                bw.Write(36 + samples.Length);
                bw.Write(0x45564157);           // WAVE
                bw.Write(0x20746d66);           // "fmt "
                bw.Write(16);
                bw.Write((short)1);             // PCM
                bw.Write(channels);
                bw.Write(rate);
                bw.Write(rate * align);
                bw.Write(align);
                bw.Write(bits);
                bw.Write(0x61746164);           // "data"
                bw.Write(samples.Length);
                bw.Write(samples);
            }
        }

        /// <summary>
        /// 16-bit samples brought up to full volume. False when there is nothing to hear in them;
        /// they are left alone then, and when they are loud already.
        /// </summary>
        public static bool Boost(byte[] bytes, int from, int count)
        {
            int peak = 0, end = from + count - 1;
            for (int i = from; i < end; i += 2)
                peak = Math.Max(peak, Math.Abs((int)BitConverter.ToInt16(bytes, i)));
            if (peak <= 30) return false;
            if (peak >= 30000) return true;
            float boost = 32767f * 0.95f / peak;
            for (int i = from; i < end; i += 2)
            {
                int v = (int)Math.Round(BitConverter.ToInt16(bytes, i) * boost);
                bytes[i] = (byte)(v & 0xFF);
                bytes[i + 1] = (byte)((v >> 8) & 0xFF);
            }
            return true;
        }

        /// <summary>A recording at full volume. Only 16-bit PCM: an 8-bit take read as pairs would be destroyed.</summary>
        public static void Normalize(string path)
        {
            try
            {
                Layout w;
                if (!Read(path, out w) || !w.Pcm || w.Bits != 16) return;
                byte[] bytes = File.ReadAllBytes(path);
                if (Boost(bytes, w.DataOffset, w.DataBytes)) File.WriteAllBytes(path, bytes);
            }
            catch (Exception fault) { Fault.Report(fault); }
        }
    }
}
