package com.southair.genshin.module.profile;

import com.southair.genshin.common.R;
import com.southair.genshin.module.profile.dto.GameProfileVO;
import com.southair.genshin.module.profile.dto.ProfileRequest;
import com.southair.genshin.security.UserContext;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * UID 档案管理。
 */
@RestController
@RequestMapping("/api/profiles")
public class ProfileController {

    private final ProfileService profileService;

    public ProfileController(ProfileService profileService) {
        this.profileService = profileService;
    }

    @GetMapping
    public R<List<GameProfileVO>> list(@RequestParam(defaultValue = "genshin") String game) {
        return R.ok(profileService.list(UserContext.require(), game));
    }

    @PostMapping
    public R<GameProfileVO> create(@RequestParam(defaultValue = "genshin") String game,
                                   @RequestBody ProfileRequest request) {
        return R.ok(profileService.create(UserContext.require(), game, request));
    }

    @PutMapping("/{uid}")
    public R<GameProfileVO> rename(@PathVariable String uid,
                                   @RequestParam(defaultValue = "genshin") String game,
                                   @RequestBody ProfileRequest request) {
        return R.ok(profileService.rename(UserContext.require(), game, uid,
                request == null ? null : request.getLabel()));
    }
}
