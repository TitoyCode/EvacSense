package com.evacsense.controller;

import com.evacsense.security.RequireRole;
import com.evacsense.security.Roles;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import javax.imageio.ImageIO;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Base64;
import java.util.Map;
import java.util.concurrent.Semaphore;

@RestController
public class FloorPlanImportController {
    private final Semaphore importSlot = new Semaphore(1);

    @RequireRole(Roles.SYSTEM_ADMIN)
    @PostMapping("/api/nav/plan-image")
    public ResponseEntity<Map<String, Object>> render(@RequestParam MultipartFile file,
            @RequestParam(defaultValue = "1") int page) {
        if (file.isEmpty() || file.getSize() > 8L * 1024 * 1024)
            return error(400, "Upload a PDF floor plan up to 8 MB.");
        if (!importSlot.tryAcquire()) return error(429, "Another PDF page is rendering. Try again shortly.");
        try (var document = Loader.loadPDF(file.getBytes())) {
            int pageCount = document.getNumberOfPages();
            if (page < 1 || page > pageCount) return error(400, "Select a page present in the PDF.");
            var bounds = document.getPage(page - 1).getCropBox();
            float longestSide = Math.max(bounds.getWidth(), bounds.getHeight());
            if (!Float.isFinite(longestSide) || longestSide <= 0) return error(400, "The PDF page is missing valid dimensions.");

            var renderer = new PDFRenderer(document);
            renderer.setSubsamplingAllowed(true);
            var image = renderer.renderImage(page - 1, Math.min(3f, 1600f / longestSide), ImageType.RGB);
            var output = new ByteArrayOutputStream();
            ImageIO.write(image, "jpeg", output);
            return ResponseEntity.ok(Map.of("status", "success", "pageCount", pageCount,
                    "image", "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(output.toByteArray())));
        } catch (IOException | IllegalArgumentException invalid) {
            return error(400, "This PDF could not be opened. Remove password protection or upload an image.");
        } finally {
            importSlot.release();
        }
    }

    private ResponseEntity<Map<String, Object>> error(int status, String message) {
        return ResponseEntity.status(status).body(Map.of("status", "error", "message", message));
    }
}
