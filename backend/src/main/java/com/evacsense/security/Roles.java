package com.evacsense.security;

import java.util.Set;

public final class Roles {
    public static final String SYSTEM_ADMIN = "System Admin";
    public static final String ADMIN = "Admin";
    public static final String COORDINATOR = "Drill Coordinator";
    public static final String TEACHER = "Teacher";
    public static final String STUDENT = "Student";
    public static final Set<String> CAMPUS = Set.of(ADMIN, COORDINATOR, TEACHER, STUDENT);

    private Roles() {}
}
