package com.evacsense.repository;

import com.evacsense.model.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

@Repository
public interface UserRepository extends JpaRepository<User, String> {
    Optional<User> findByEmail(String email);
    List<User> findByStatus(String status);
    Optional<User> findByIdOrEmail(String id, String email);
    List<User> findByRoleIn(List<String> roles);

    @Transactional
    @Modifying
    @Query("UPDATE User u SET u.googleSubject = :subject WHERE u.id = :id AND u.status = 'active' AND (u.googleSubject IS NULL OR u.googleSubject = :subject)")
    int bindGoogle(@Param("id") String id, @Param("subject") String subject);

    @Transactional
    @Modifying
    @Query(value = """
            INSERT INTO users (id, name, email, role, department, status, google_subject, "failedAttempts", "createdAt", "updatedAt")
            VALUES (:id, :name, :email, :role, '', 'Pending Approval', :subject, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            ON CONFLICT DO NOTHING
            """, nativeQuery = true)
    int insertGoogleRegistration(@Param("id") String id, @Param("name") String name,
                                 @Param("email") String email, @Param("role") String role,
                                 @Param("subject") String subject);

    @Transactional
    @Modifying
    @Query("UPDATE User u SET u.status = :decision WHERE u.id = :id AND u.status = 'Pending Approval' AND u.role IN ('Student', 'Teacher', 'Drill Coordinator')")
    int reviewRegistration(@Param("id") String id, @Param("decision") String decision);
}
