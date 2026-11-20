package com.evacsense.model;

import jakarta.persistence.*;

@Entity
@Table(name = "floor_plans", uniqueConstraints = @UniqueConstraint(columnNames = {"building", "floor"}))
public class FloorPlan {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Integer id;
    @Column(nullable = false)
    private String building;
    @Column(nullable = false)
    private int floor;
    @Column(nullable = false, columnDefinition = "TEXT")
    private String image;

    protected FloorPlan() {}

    public FloorPlan(String building, int floor, String image) {
        this.building = building;
        this.floor = floor;
        this.image = image;
    }

    public int getFloor() { return floor; }
    public String getImage() { return image; }
}
