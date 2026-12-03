import { Document, Page, Text } from "@react-pdf/renderer";
import { createElement as h } from "react";
import { COVER_LETTER_LINE_HEIGHT, coverLetterParagraphs, coverLetterPdfLine, type CoverLetterLayout } from "@/lib/coverLetterFile";
import { pdfFontFor, registerPdfFonts } from "@/lib/pdfFonts";

const POINTS_PER_INCH = 72;
const PARAGRAPH_GAP_PT = 12;

export function CoverLetterPdf({ text, layout }: { text: string; layout: CoverLetterLayout }) {
  registerPdfFonts();
  const { margins, name, sizePt } = layout;
  const font = pdfFontFor(layout.fontFamily, false, false);
  return h(
    Document,
    { title: [name, "Cover letter"].filter(Boolean).join(" "), author: name },
    h(
      Page,
      {
        size: "LETTER",
        style: {
          paddingTop: margins.top * POINTS_PER_INCH,
          paddingBottom: margins.bottom * POINTS_PER_INCH,
          paddingLeft: margins.left * POINTS_PER_INCH,
          paddingRight: margins.right * POINTS_PER_INCH,
        },
      },
      ...coverLetterParagraphs(text).map((lines, i) =>
        h(
          Text,
          { key: i, style: { ...font, fontSize: sizePt, lineHeight: COVER_LETTER_LINE_HEIGHT, marginBottom: PARAGRAPH_GAP_PT } },
          lines.map(coverLetterPdfLine).join("\n"),
        ),
      ),
    ),
  );
}
