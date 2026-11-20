package com.evacsense.repository;

import com.evacsense.model.FloorPlan;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.Optional;

public interface FloorPlanRepository extends JpaRepository<FloorPlan, Integer> {
    Optional<FloorPlan> findByBuildingAndFloor(String building, int floor);
}
