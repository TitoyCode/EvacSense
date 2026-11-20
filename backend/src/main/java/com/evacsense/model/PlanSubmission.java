package com.evacsense.model;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "plan_submissions")
public class PlanSubmission {
    @Id private String id;
    @Column(nullable = false) private String building;
    @Column(nullable = false) private Integer floor;
    @Column(nullable = false) private String filename;
    @Column(nullable = false) private String contentType;
    @Column(nullable = false) private String submittedBy;
    @Column(nullable = false) private Instant submittedAt;
    @Column(columnDefinition = "TEXT") private String notes;
    @Column(nullable = false, columnDefinition = "TEXT") private String payload;
    private Instant mappedAt;

    protected PlanSubmission() {}

    public PlanSubmission(String building, int floor, String filename, String contentType, String submittedBy, String notes, String payload) {
        this.id = UUID.randomUUID().toString();
        this.building = building;
        this.floor = floor;
        this.filename = filename;
        this.contentType = contentType;
        this.submittedBy = submittedBy;
        this.submittedAt = Instant.now();
        this.notes = notes;
        this.payload = payload;
    }
    public String getId() { return id; }
    public String getBuilding() { return building; }
    public Integer getFloor() { return floor; }
    public String getFilename() { return filename; }
    public String getContentType() { return contentType; }
    public String getSubmittedBy() { return submittedBy; }
    public Instant getSubmittedAt() { return submittedAt; }
    public String getNotes() { return notes; }
    public String getPayload() { return payload; }
    public Instant getMappedAt() { return mappedAt; }
    public void markMapped() { if (mappedAt == null) mappedAt = Instant.now(); }
}
