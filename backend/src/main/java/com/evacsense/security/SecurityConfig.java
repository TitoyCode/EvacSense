package com.evacsense.security;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class SecurityConfig implements WebMvcConfigurer {

    @Autowired
    private RbacInterceptor rbacInterceptor;
    @Value("${evacsense.web.origins:http://localhost:3000,http://127.0.0.1:3000}")
    private String[] webOrigins;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        // Apply RBAC interceptor to all endpoints
        registry.addInterceptor(rbacInterceptor).addPathPatterns("/**");
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/**")
                .allowedOrigins(webOrigins)
                .allowedMethods("GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH")
                .allowedHeaders("Authorization", "Content-Type")
                .maxAge(3600);
    }
}
