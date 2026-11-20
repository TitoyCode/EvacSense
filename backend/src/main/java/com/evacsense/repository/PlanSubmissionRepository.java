package com.evacsense.repository;

import com.evacsense.model.PlanSubmission;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import java.time.Instant;
import java.util.List;

public interface PlanSubmissionRepository extends JpaRepository<PlanSubmission, String> {
    interface Summary {
        String getId();
        String getBuilding();
        int getFloor();
        String getFilename();
        String getContentType();
        String getSubmittedBy();
        Instant getSubmittedAt();
        String getNotes();
        Instant getMappedAt();
    }

    @Query("""
            SELECT p.id AS id, p.building AS building, p.floor AS floor, p.filename AS filename,
                   p.contentType AS contentType, p.submittedBy AS submittedBy, p.submittedAt AS submittedAt,
                   p.notes AS notes, p.mappedAt AS mappedAt
            FROM PlanSubmission p ORDER BY p.submittedAt DESC
            """)
    List<Summary> summaries();
    long countByMappedAtIsNull();
}
