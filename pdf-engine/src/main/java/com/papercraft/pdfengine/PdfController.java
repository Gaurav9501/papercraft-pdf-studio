
package com.papercraft.pdfengine;

import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.bind.annotation.CrossOrigin;
import java.io.IOException;

@RestController
@RequestMapping("/api/pdf")
@CrossOrigin(origins = {
    "http://localhost:3000",
    "http://localhost:8081",
    "https://papercraft-pdf-studio.onrender.com"
})
public class PdfController {

    private final PdfTextService pdfTextService;

    public PdfController(PdfTextService pdfTextService) {
        this.pdfTextService = pdfTextService;
    }

    @PostMapping(
            value = "/analyze",
            consumes = MediaType.MULTIPART_FORM_DATA_VALUE
    )
    public ResponseEntity<?> analyze(
            @RequestParam("file") MultipartFile file
    ) {

        try {
            if (file.isEmpty()) {
                return ResponseEntity.badRequest()
                        .body("No PDF uploaded.");
            }

            if (file.getSize() > 50L * 1024 * 1024) {
                return ResponseEntity.badRequest()
                        .body("Maximum PDF size is 50 MB.");
            }

            String filename = file.getOriginalFilename();

            if (filename == null ||
                    !filename.toLowerCase().endsWith(".pdf")) {

                return ResponseEntity.badRequest()
                        .body("Only PDF files are supported.");
            }

            return ResponseEntity.ok(
                    pdfTextService.analyze(file.getBytes())
            );

        } catch (IOException e) {
            return ResponseEntity.badRequest()
                    .body("Could not analyze PDF: " + e.getMessage());
        }
    }

    @GetMapping("/health")
    public ResponseEntity<String> health() {
        return ResponseEntity.ok("PDF Engine is running");
    }
}
