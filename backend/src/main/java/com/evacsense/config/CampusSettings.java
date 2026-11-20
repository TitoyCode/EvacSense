package com.evacsense.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;

@Component
public class CampusSettings {
    @Value("${evacsense.campus.name:CIT University}")
    private String name;
    @Value("${evacsense.campus.domains:cit.edu,student.cit.edu}")
    private String domains;
    @Value("${evacsense.campus.managed:false}")
    private boolean managed;
    @Value("${evacsense.demo.auth:false}")
    private boolean demoAuth;
    @Value("${evacsense.hosted:false}")
    private boolean hosted;

    public String name() { return name; }
    public boolean managed() { return managed; }
    public boolean demoAuth() { return !hosted && demoAuth; }
    public boolean hasCitDirectory() { return !hosted && !managed && "CIT University".equals(name); }
    public List<String> domains() {
        return Arrays.stream(domains.split(",")).map(String::strip)
                .map(domain -> domain.toLowerCase(Locale.ROOT)).filter(domain -> !domain.isEmpty()).toList();
    }
    public boolean accepts(String email) {
        if (email == null) return false;
        int separator = email.indexOf('@');
        return separator > 0 && separator == email.lastIndexOf('@')
                && domains().contains(email.substring(separator + 1).toLowerCase(Locale.ROOT));
    }
}
