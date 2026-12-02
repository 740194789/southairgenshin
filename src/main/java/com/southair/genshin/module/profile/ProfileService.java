package com.southair.genshin.module.profile;

import com.southair.genshin.common.BusinessException;
import com.southair.genshin.common.GameType;
import com.southair.genshin.module.mihoyo.MihoyoBindingRepository;
import com.southair.genshin.module.profile.dto.GameProfileVO;
import com.southair.genshin.module.profile.dto.ProfileRequest;
import com.southair.genshin.module.resource.AccountResourceRepository;
import com.southair.genshin.module.wish.WishRecordRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * UID 档案服务：默认档案 + 用户创建的多 UID 档案。
 */
@Service
public class ProfileService {

    private final GameProfileRepository profileRepository;
    private final WishRecordRepository wishRepository;
    private final AccountResourceRepository resourceRepository;
    private final MihoyoBindingRepository bindingRepository;

    public ProfileService(GameProfileRepository profileRepository,
                          WishRecordRepository wishRepository,
                          AccountResourceRepository resourceRepository,
                          MihoyoBindingRepository bindingRepository) {
        this.profileRepository = profileRepository;
        this.wishRepository = wishRepository;
        this.resourceRepository = resourceRepository;
        this.bindingRepository = bindingRepository;
    }

    public List<GameProfileVO> list(Long userId, String game) {
        String base = GameType.base(game);
        List<GameProfileVO> result = new ArrayList<>();
        result.add(build(userId, base, "", "默认档案", true));
        for (GameProfile profile : profileRepository.findByUserIdAndGameOrderByUidAsc(userId, base)) {
            result.add(build(userId, base, profile.getUid(), labelOf(profile), false));
        }
        return result;
    }

    @Transactional
    public GameProfileVO create(Long userId, String game, ProfileRequest request) {
        String base = GameType.base(game);
        String uid = request == null || request.getUid() == null ? "" : request.getUid().trim();
        if (!uid.matches("\\d{9,10}")) {
            throw new BusinessException("UID 应为 9–10 位数字");
        }
        String label = normalizeLabel(request.getLabel(), uid);
        GameProfile profile = profileRepository.findByUserIdAndGameAndUid(userId, base, uid)
                .orElseGet(GameProfile::new);
        profile.setUserId(userId);
        profile.setGame(base);
        profile.setUid(uid);
        if (profile.getLabel() == null || !profile.getLabel().equals(label)) {
            profile.setLabel(label);
        }
        profileRepository.save(profile);
        return build(userId, base, uid, label, false);
    }

    @Transactional
    public GameProfileVO rename(Long userId, String game, String uid, String label) {
        String base = GameType.base(game);
        GameProfile profile = profileRepository.findByUserIdAndGameAndUid(userId, base, uid)
                .orElseThrow(() -> new BusinessException("没有找到这个 UID 档案"));
        profile.setLabel(normalizeLabel(label, uid));
        profileRepository.save(profile);
        return build(userId, base, uid, labelOf(profile), false);
    }

    /** 绑定米游社等场景自动建档案；失败不影响主流程。 */
    @Transactional
    public void ensure(Long userId, String game, String uid) {
        String base = GameType.base(game);
        String value = uid == null ? "" : uid.trim();
        if (value.isEmpty()) {
            return;
        }
        if (profileRepository.findByUserIdAndGameAndUid(userId, base, value).isPresent()) {
            return;
        }
        GameProfile profile = new GameProfile();
        profile.setUserId(userId);
        profile.setGame(base);
        profile.setUid(value);
        profile.setLabel("UID " + value);
        profileRepository.save(profile);
    }

    /**
     * 全量备份 / 同步使用的所有档案键：默认档案 + 已创建档案 + 数据里出现过的键。
     */
    public List<String> allKeys(Long userId) {
        Set<String> keys = new LinkedHashSet<>();
        for (String base : new String[]{GameType.GENSHIN, GameType.STAR_RAIL}) {
            keys.add(base);
            for (GameProfile profile : profileRepository.findByUserIdAndGameOrderByUidAsc(userId, base)) {
                keys.add(GameType.key(base, profile.getUid()));
            }
        }
        for (String key : wishRepository.listGameKeys(userId)) {
            keys.add(GameType.normalize(key));
        }
        for (String key : resourceRepository.listGameKeys(userId)) {
            keys.add(GameType.normalize(key));
        }
        return new ArrayList<>(keys);
    }

    private GameProfileVO build(Long userId, String base, String uid, String label, boolean isDefault) {
        String key = GameType.key(base, uid);
        GameProfileVO vo = new GameProfileVO();
        vo.setGame(base);
        vo.setKey(key);
        vo.setUid(uid);
        vo.setLabel(label);
        vo.setDefault(isDefault);
        vo.setWishCount(wishRepository.countByUserIdAndGame(userId, key));
        vo.setHasResource(resourceRepository.findByUserIdAndGame(userId, key).isPresent());
        vo.setHasBinding(bindingRepository.findByUserIdAndGame(userId, key).isPresent());
        return vo;
    }

    private String labelOf(GameProfile profile) {
        return normalizeLabel(profile.getLabel(), profile.getUid());
    }

    private String normalizeLabel(String label, String uid) {
        String value = label == null ? "" : label.trim();
        if (value.isEmpty()) {
            value = "UID " + uid;
        }
        return value.length() > 24 ? value.substring(0, 24) : value;
    }
}
