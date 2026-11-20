package com.evacsense.config;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.jpa.EntityManagerFactoryBuilder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;

import javax.sql.DataSource;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.HashMap;
import java.util.Map;

@Configuration
public class DatabaseConfig {
    @Value("${supabase.db.url:}")
    private String url;
    @Value("${supabase.db.username:}")
    private String username;
    @Value("${supabase.db.password:}")
    private String password;
    @Value("${supabase.db.schema:evac_main}")
    private String schema;
    @Value("${supabase.db.pool-size:3}")
    private int poolSize;
    @Value("${evacsense.hosted:false}")
    private boolean hosted;

    @Bean
    public DataSource dataSource() throws SQLException {
        if (url.isBlank()) {
            if (hosted) throw new IllegalStateException("Set SUPABASE_DB_URL for hosted EvacSense.");
            return new DriverManagerDataSource("jdbc:sqlite:evacsense.sqlite");
        }
        if (!url.startsWith("jdbc:postgresql://") || username.isBlank() || password.isBlank()
                || !schema.matches("evac_[a-z0-9_]{1,48}") || poolSize < 1 || poolSize > 10) {
            throw new IllegalStateException("Configure a PostgreSQL JDBC address, database role, password, and EvacSense schema.");
        }
        if (hosted && !url.matches(".*[?&]sslmode=verify-full(?:&.*)?")) {
            throw new IllegalStateException("Hosted Supabase requires sslmode=verify-full and a trusted root certificate.");
        }

        try (var connection = DriverManager.getConnection(url, username, password);
             var statement = connection.createStatement()) {
            statement.execute("CREATE SCHEMA IF NOT EXISTS " + schema);
            statement.execute("REVOKE ALL ON SCHEMA " + schema + " FROM PUBLIC");
        }

        var config = new HikariConfig();
        config.setJdbcUrl(url);
        config.setUsername(username);
        config.setPassword(password);
        config.setSchema(schema);
        config.setPoolName(schema);
        config.setMaximumPoolSize(poolSize);
        config.setMinimumIdle(0);
        config.setConnectionTimeout(8000);
        return new HikariDataSource(config);
    }

    @Bean
    public LocalContainerEntityManagerFactoryBean entityManagerFactory(
            EntityManagerFactoryBuilder builder, DataSource dataSource) {
        Map<String, Object> properties = new HashMap<>();
        properties.put("hibernate.dialect", url.isBlank()
                ? "org.hibernate.community.dialect.SQLiteDialect" : "org.hibernate.dialect.PostgreSQLDialect");
        if (!url.isBlank()) properties.put("hibernate.default_schema", schema);
        properties.put("hibernate.hbm2ddl.auto", "update");
        properties.put("hibernate.hbm2ddl.halt_on_error", !url.isBlank());
        return builder.dataSource(dataSource).packages("com.evacsense.model").properties(properties).build();
    }
}
