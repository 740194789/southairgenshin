package com.southair.genshin.module.profile;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface GameProfileRepository extends JpaRepository<GameProfile, Long> {

    List<GameProfile> findByUserIdAndGameOrderByUidAsc(Long userId, String game);

    Optional<GameProfile> findByUserIdAndGameAndUid(Long userId, String game, String uid);

    List<GameProfile> findByUserId(Long userId);
}
