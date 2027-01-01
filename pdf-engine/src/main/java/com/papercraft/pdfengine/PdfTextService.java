
package com.papercraft.pdfengine;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

@Service
public class PdfTextService {

    public record TextItem(
            String text,
            float x,
            float y,
            float width,
            float height,
            float fontSize,
            String fontName,
            float rotation
    ) {}

    public record PageData(
            int pageNumber,
            float width,
            float height,
            int rotation,
            List<TextItem> items
    ) {}

    public record DocumentData(
            int pageCount,
            List<PageData> pages
    ) {}

    public DocumentData analyze(byte[] bytes) throws IOException {

        try (PDDocument document = Loader.loadPDF(bytes)) {

            if (document.isEncrypted()) {
                throw new IOException(
                        "Encrypted PDFs are not currently supported."
                );
            }

            List<PageData> pages = new ArrayList<>();

            for (int i = 0; i < document.getNumberOfPages(); i++) {

                PDPage page = document.getPage(i);

                float pageWidth = page.getCropBox().getWidth();
                float pageHeight = page.getCropBox().getHeight();

                int rotation = page.getRotation();

                List<TextItem> items = new ArrayList<>();

                PDFTextStripper stripper = new PDFTextStripper() {

                    @Override
                    protected void processTextPosition(
                            TextPosition position
                    ) {

                        String text = position.getUnicode();

                        if (text == null || text.isEmpty()) {
                            return;
                        }

                        String fontName = "Unknown";

                        if (position.getFont() != null) {
                            fontName = position.getFont().getName();
                        }

                        float x = position.getXDirAdj();

                        // TextPosition Y is approximately the baseline.
                        // Convert it into a top-origin bounding box.
                        float baseline = position.getYDirAdj();

                        float width = position.getWidthDirAdj();
                        float height = position.getHeightDir();

                        float y = baseline - height;

                        items.add(new TextItem(
                                text,
                                x,
                                y,
                                width,
                                height,
                                position.getFontSizeInPt(),
                                fontName,
                                position.getDir()
                        ));
                    }
                };

                stripper.setSortByPosition(true);
                stripper.setStartPage(i + 1);
                stripper.setEndPage(i + 1);

                stripper.getText(document);

                pages.add(new PageData(
                        i + 1,
                        pageWidth,
                        pageHeight,
                        rotation,
                        items
                ));
            }

            return new DocumentData(
                    document.getNumberOfPages(),
                    pages
            );
        }
    }
}
