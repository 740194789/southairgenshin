package com.southair.genshin.module.mihoyo;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface MihoyoBindingRepository extends JpaRepository<MihoyoBinding, Long> {

    Optional<MihoyoBinding> findByUserIdAndGame(Long userId, String game);

    List<MihoyoBinding> findByAutoCheckInTrue();
}
