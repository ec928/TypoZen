# A Word file with the parts real ones seldom have, for docx-reader-selftest.mjs: tracked changes, content
# controls, smart tags, simple and complex fields, notes, nested tables, text boxes, floats, sections.
param([string]$Out)
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w16se="http://schemas.microsoft.com/office/word/2015/wordml/symex"'
function Run($t, $p = '') { "<w:r>$(if ($p) { "<w:rPr>$p</w:rPr>" })<w:t xml:space='preserve'>$t</w:t></w:r>" }
function P($inner, $pp = '') { "<w:p>$(if ($pp) { "<w:pPr>$pp</w:pPr>" })$inner</w:p>" }
function Li($t, $n, $l = 0) { P (Run $t) "<w:numPr><w:ilvl w:val='$l'/><w:numId w:val='$n'/></w:numPr>" }
function Shape($fill, $line, $style, $x) { "<wp:anchor relativeHeight='5'><wp:positionH relativeFrom='column'><wp:posOffset>$x</wp:posOffset></wp:positionH><wp:positionV relativeFrom='paragraph'><wp:align>top</wp:align></wp:positionV><wp:extent cx='1270000' cy='635000'/><wp:wrapNone/><wp:docPr id='1' descr='A box'/><a:graphic><a:graphicData><wps:wsp><wps:spPr><a:xfrm flipH='1'/><a:prstGeom prst='rect'/>$fill<a:ln w='12700'>$line</a:ln><a:effectLst><a:outerShdw blurRad='50800' dist='38100' dir='2700000'/></a:effectLst></wps:spPr>$style<wps:txbx><w:txbxContent>$(P (Run 'In the box') '<w:pStyle w:val="Quote"/>')$(Li 'boxed item' 1)</w:txbxContent></wps:txbx><wps:bodyPr lIns='0' anchor='ctr'/></wps:wsp></a:graphicData></a:graphic></wp:anchor>" }
$fld = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>9</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'
$pic = '<wp:docPr id="2" title="Dot"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>'
$solid = '<a:solidFill><a:srgbClr val="FFEEDD"/></a:solidFill>'
$cell = '<w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:shd w:fill="D9E2F3"/><w:vAlign w:val="center"/><w:tcMar><w:top w:w="40" w:type="dxa"/><w:start w:w="90" w:type="dxa"/></w:tcMar></w:tcPr>'
$sect = '<w:headerReference w:type="default" r:id="rHdr"/><w:footerReference w:type="default" r:id="rFtr"/>'
$body = (P (Run 'Heading one') '<w:pStyle w:val="Heading1"/>') +
  (P ((Run 'Plain ') + (Run 'bold ' '<w:b/>') + (Run 'not bold ' '<w:b w:val="0"/>') + (Run 'italic ' '<w:i/>') + (Run 'under ' '<w:u w:val="single"/>') + (Run 'struck ' '<w:strike/>') + (Run '2' '<w:vertAlign w:val="superscript"/>') + (Run '3' '<w:vertAlign w:val="subscript"/>') + (Run 'mono' '<w:rFonts w:ascii="Consolas"/>') + (Run 'hidden' '<w:vanish/>') + (Run 'styled' '<w:rStyle w:val="Strong"/><w:color w:val="FF0000"/><w:highlight w:val="yellow"/><w:sz w:val="28"/>')) '<w:jc w:val="center"/><w:spacing w:before="120" w:after="240" w:line="360" w:lineRule="auto"/><w:ind w:left="720" w:hanging="360"/><w:tabs><w:tab w:val="left" w:pos="1440"/><w:tab w:val="right" w:pos="9000"/></w:tabs>') +
  (P ('<w:ins>' + (Run 'inserted ') + '</w:ins><w:del><w:r><w:delText>deleted</w:delText></w:r></w:del><w:smartTag><w:smartTagPr/>' + (Run 'smart ') + '<w:sdt><w:sdtPr><w:rPr><w:b/></w:rPr></w:sdtPr><w:sdtContent>' + (Run 'control ') + '</w:sdtContent></w:sdt></w:smartTag><w:fldSimple w:instr=" DATE ">' + (Run 'today ') + '</w:fldSimple><w:bookmarkStart w:id="1" w:name="here"/><w:bookmarkEnd w:id="1"/><w:hyperlink r:id="rLink">' + (Run 'a link') + '</w:hyperlink> <w:hyperlink w:anchor="here">' + (Run 'inside') + '</w:hyperlink>')) +
  (P ((Run 'Notes') + '<w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:endnoteReference w:id="1"/></w:r><w:r><w:tab/><w:noBreakHyphen/><w:softHyphen/><w:br/><w:t>after</w:t></w:r>')) +
  '<w:p/>' + (P '' '<w:rPr><w:sz w:val="40"/></w:rPr>') +
  (Li 'one' 1) + (Li 'sub' 1 1) + (Li 'two' 1) + (Li 'dot' 2) + (Li 'square' 2 1) + (Li 'symbol' 2 2) + (Li 'letters' 3) +
  (P (Run 'A quote') '<w:pStyle w:val="Quote"/>') + (P (Run 'code()') '<w:pStyle w:val="CodeBlock"/>') +
  (P (Run 'Ruled') '<w:pBdr><w:top w:val="single" w:sz="8" w:space="1" w:color="FF0000"/><w:left w:val="dashed" w:sz="4"/><w:bottom w:val="double" w:sz="4" w:space="4"/><w:end w:val="dotted" w:sz="4"/></w:pBdr><w:shd w:fill="eeeeee"/>') +
  (P '' '<w:pBdr><w:bottom w:val="single" w:sz="6"/></w:pBdr>') +
  (P ((Run 'before the break') + '<w:r><w:br w:type="page"/></w:r>')) + (P ('<w:r><w:br w:type="page"/></w:r>' + (Run 'after it'))) + (P (Run 'own page') '<w:pageBreakBefore/>') +
  '<w:tbl><w:tblPr><w:tblStyle w:val="Grid"/><w:tblW w:w="5000" w:type="pct"/><w:jc w:val="center"/><w:tblBorders><w:top w:val="single"/></w:tblBorders><w:tblCellMar><w:top w:w="57" w:type="dxa"/><w:left w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="3000"/></w:tblGrid>' +
  "<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val='600'/><w:tblHeader/></w:trPr><w:tc>$cell$(P (Run 'Head'))</w:tc><w:tc>$(P (Run 'Two'))</w:tc></w:tr>" +
  "<w:tr><w:tc><w:tcPr><w:vMerge w:val='restart'/></w:tcPr>$(Li 'cell item' 1)<w:p/>$(P (Run 'after gap'))</w:tc><w:tc><w:tbl><w:tr><w:tc>$(P (Run 'nested'))</w:tc></w:tr></w:tbl><w:sdt><w:sdtContent>$(P (Run 'in a control'))</w:sdtContent></w:sdt></w:tc></w:tr>" +
  "<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc><w:tc>$(P (Run 'last'))</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:gridSpan w:val='2'/></w:tcPr>$(P (Run 'wide'))</w:tc></w:tr></w:tbl>" +
  (P ((Run 'Boxes') + "<w:r><mc:AlternateContent><mc:Choice Requires='wps'><w:drawing>$(Shape $solid '<a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:prstDash val="dash"/>' '' 127000)</w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape/></w:pict></mc:Fallback></mc:AlternateContent></w:r>")) +
  (P ("<w:r><w:drawing>$(Shape '' '<a:noFill/>' '<wps:style><a:fillRef idx="1"><a:schemeClr val="bg1"/></a:fillRef></wps:style>' 0)</w:drawing></w:r>")) +
  (P ("<w:r><w:drawing><wp:inline><wp:extent cx='127000' cy='127000'/>$pic</wp:inline></w:drawing></w:r><w:r><w:drawing><wp:anchor><wp:positionH relativeFrom='column'><wp:align>right</wp:align></wp:positionH><wp:extent cx='254000' cy='254000'/>$pic</wp:anchor></w:drawing></w:r><w:r><w:pict><v:shape style='width:20pt;height:10pt'><v:imagedata r:id='rImg'/></v:shape></w:pict></w:r>")) +
  (P ('<w:r><w:drawing><wp:anchor><wp:extent cx="1270000" cy="0"/><wp:wrapNone/><a:graphic><a:graphicData><wps:wsp><wps:spPr><a:prstGeom prst="line"/><a:ln w="9525"><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill></a:ln></wps:spPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>' + (Run 'Lined'))) +
  "<w:sdt><w:sdtPr/><w:sdtContent>$(P (Run 'Block control'))</w:sdtContent></w:sdt><w:ins>$(P (Run 'Block insert'))</w:ins><w:del>$(P (Run 'Block delete'))</w:del>" +
  (P ((Run 'Symbols ') + '<w:r><w:sym w:font="Wingdings" w:char="F0FC"/><w:sym w:font="Symbol" w:char="F061"/><w:sym w:font="Wingdings" w:char="F0FE"/></w:r><w:r><mc:AlternateContent><mc:Choice Requires="w16se"><w16se:symEx w16se:font="Segoe UI Emoji" w16se:char="1F60A"/></mc:Choice><mc:Fallback><w:t>x</w:t></mc:Fallback></mc:AlternateContent></w:r>')) +
  (P (Run 'was bold ' '<w:rPrChange w:id="9"><w:rPr><w:b/></w:rPr></w:rPrChange>') '<w:pPrChange w:id="8"><w:pPr><w:jc w:val="right"/></w:pPr></w:pPrChange>') +
  (P ((Run 'Contents ') + (Run '12' '<w:webHidden/>'))) +
  (P ('<w:r><w:object><v:shape style="width:20pt;height:10pt"><v:imagedata r:id="rImg"/></v:shape></w:object></w:r>')) +
  (Li 'carries on' 1) + (Li 'begins again' 4) + (Li 'next' 4) +
  (P (Run 'Section end') "<w:sectPr>$sect<w:type w:val='continuous'/><w:pgSz w:w='16838' w:h='11906'/><w:pgMar w:top='720' w:right='900' w:bottom='720' w:left='900' w:header='300' w:footer='300'/><w:titlePg/></w:sectPr>") +
  (P (Run 'Second section') '<w:outlineLvl w:val="1"/>') + "<w:sectPr>$sect<w:pgSz w:w='11906' w:h='16838'/><w:pgNumType w:fmt='lowerRoman' w:start='3'/></w:sectPr>"
function Lvl($i, $fmt, $text, $font = '') { "<w:lvl w:ilvl='$i'><w:start w:val='1'/><w:numFmt w:val='$fmt'/><w:lvlText w:val='$text'/><w:suff w:val='space'/><w:pPr><w:ind w:left='$(720 * ($i + 1))'/></w:pPr>$(if ($font) { "<w:rPr><w:rFonts w:ascii='$font'/></w:rPr>" })</w:lvl>" }
$dec = Lvl 0 decimal '%1)'
$let = Lvl 1 lowerLetter '(%2)'
$b0 = Lvl 0 bullet 'o' 'Courier New'
$b1 = Lvl 1 bullet ([char]0xF0A7) Wingdings
$b2 = Lvl 2 bullet ([char]0xF0B7) Symbol
$rom = Lvl 0 upperRoman '%1.'
$parts = [ordered]@{
  'docProps/core.xml' = '<cp:coreProperties xmlns:cp="c" xmlns:dc="d"><dc:title> The sample </dc:title><dc:creator>Nobody</dc:creator></cp:coreProperties>'
  'word/_rels/document.xml.rels' = '<Relationships xmlns="p"><Relationship Id="rLink" Type="hyperlink" Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"/><Relationship Id="rImg" Type="image" Target="media/dot.png"/><Relationship Id="rHdr" Type="header" Target="header1.xml"/><Relationship Id="rFtr" Type="footer" Target="footer1.xml"/></Relationships>'
  'word/theme/theme1.xml' = '<a:theme xmlns:a="a"><a:fontScheme><a:majorFont><a:latin typeface="Cambria"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:theme>'
  'word/settings.xml' = "<w:settings $ns><w:evenAndOddHeaders/></w:settings>"
  'word/styles.xml' = "<w:styles $ns><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme='minorHAnsi'/><w:sz w:val='22'/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after='160' w:line='259' w:lineRule='auto'/></w:pPr></w:pPrDefault></w:docDefaults>" +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:pBdr><w:bottom w:val="single" w:sz="4"/></w:pBdr><w:spacing w:before="240"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:asciiTheme="majorHAnsi"/><w:b/><w:color w:val="2F5496"/><w:sz w:val="32"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="right"/><w:contextualSpacing/></w:pPr><w:rPr><w:i/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Listing"/><w:rPr><w:rFonts w:ascii="Courier New"/><w:shd w:fill="F0F0F0"/></w:rPr></w:style><w:style w:type="character" w:styleId="Strong"><w:name w:val="Strong"/><w:rPr><w:b/><w:caps/></w:rPr></w:style>' +
    '<w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single"/></w:tblBorders><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr></w:style></w:styles>'
  'word/numbering.xml' = "<w:numbering $ns><w:abstractNum w:abstractNumId='0'>$dec$let</w:abstractNum><w:abstractNum w:abstractNumId='1'>$b0$b1$b2</w:abstractNum><w:num w:numId='1'><w:abstractNumId w:val='0'/></w:num><w:num w:numId='2'><w:abstractNumId w:val='1'/></w:num><w:num w:numId='3'><w:abstractNumId w:val='0'/><w:lvlOverride w:ilvl='0'>$rom</w:lvlOverride></w:num><w:num w:numId='4'><w:abstractNumId w:val='0'/><w:lvlOverride w:ilvl='0'><w:startOverride w:val='1'/></w:lvlOverride></w:num></w:numbering>"
  'word/_rels/footnotes.xml.rels' = '<Relationships xmlns="p"><Relationship Id="rN" Type="hyperlink" Target="https://example.com/note" TargetMode="External"/></Relationships>'
  'word/footnotes.xml' = "<w:footnotes $ns><w:footnote w:id='-1' w:type='separator'>$(P (Run 'sep'))</w:footnote><w:footnote w:id='1'>$(P ('<w:smartTag>' + (Run 'Tagged ') + '</w:smartTag><w:del>' + (Run 'gone') + '</w:del><w:sdt><w:sdtContent>' + (Run 'note ') + '</w:sdtContent></w:sdt><w:hyperlink r:id="rN">' + (Run 'link') + '</w:hyperlink>') '<w:jc w:val="left"/>')$(P (Run 'second line'))</w:footnote></w:footnotes>"
  'word/endnotes.xml' = "<w:endnotes $ns><w:endnote w:id='1'>$(P (Run 'The end'))</w:endnote></w:endnotes>"
  'word/header1.xml' = "<w:hdr $ns>$(P ((Run 'Page ') + $fld + '<w:fldSimple w:instr=" NUMPAGES ">' + (Run '12') + '</w:fldSimple>'))</w:hdr>"
  'word/footer1.xml' = "<w:ftr $ns><w:sdt><w:sdtContent>$(P $fld '<w:pBdr><w:top w:val="single"/></w:pBdr>')$(P ('<w:sdt><w:sdtContent><w:fldSimple w:instr=" PAGE ">' + (Run '7') + '</w:fldSimple></w:sdtContent></w:sdt>'))</w:sdtContent></w:sdt></w:ftr>"
  'word/document.xml' = "<w:document $ns><w:body>$body</w:body></w:document>"
}
if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out }
$zip = [IO.Compression.ZipFile]::Open($Out, 'Create')
try {
  foreach ($k in $parts.Keys) { [void][xml]$parts[$k]; $w = New-Object IO.StreamWriter($zip.CreateEntry($k).Open(), (New-Object Text.UTF8Encoding($false))); $w.Write($parts[$k]); $w.Dispose() }
  $png = [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
  $s = $zip.CreateEntry('word/media/dot.png').Open(); $s.Write($png, 0, $png.Length); $s.Dispose()
} finally { $zip.Dispose() }
