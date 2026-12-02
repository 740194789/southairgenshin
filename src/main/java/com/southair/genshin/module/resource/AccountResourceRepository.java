package com.southair.genshin.module.resource;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface AccountResourceRepository extends JpaRepository<AccountResource, Long> {

    Optional<AccountResource> findByUserIdAndGame(Long userId, String game);

    @Query("select distinct r.game from AccountResource r where r.userId = :userId")
    List<String> listGameKeys(@Param("userId") Long userId);
}
