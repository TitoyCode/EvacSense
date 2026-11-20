package com.evacsense.controller;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;

import javax.imageio.ImageIO;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.Base64;

import static org.junit.jupiter.api.Assertions.*;

class FloorPlanImportControllerTest {
    @Test
    void rendersTheSelectedPdfPageAsAnImage() throws Exception {
        var output = new ByteArrayOutputStream();
        try (var pdf = new PDDocument()) {
            pdf.addPage(new PDPage(new PDRectangle(500, 1000)));
            pdf.addPage(new PDPage(new PDRectangle(1200, 600)));
            pdf.save(output);
        }
        var file = new MockMultipartFile("file", "floor-plans.pdf", "application/pdf", output.toByteArray());
        var controller = new FloorPlanImportController();
        var response = controller.render(file, 2);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(2, response.getBody().get("pageCount"));
        String image = (String) response.getBody().get("image");
        assertTrue(image.startsWith("data:image/jpeg;base64,"));
        byte[] bytes = Base64.getDecoder().decode(image.split(",", 2)[1]);
        var raster = ImageIO.read(new ByteArrayInputStream(bytes));
        assertEquals(1600, raster.getWidth());
        assertEquals(800, raster.getHeight());
        assertEquals(HttpStatus.BAD_REQUEST, controller.render(file, 3).getStatusCode());
    }
}
