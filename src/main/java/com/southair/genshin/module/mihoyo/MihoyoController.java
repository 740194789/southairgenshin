package com.southair.genshin.module.mihoyo;

import com.southair.genshin.common.R;
import com.southair.genshin.module.mihoyo.dto.MihoyoBindRequest;
import com.southair.genshin.module.mihoyo.dto.MihoyoBindingVO;
import com.southair.genshin.module.mihoyo.dto.MihoyoCheckInVO;
import com.southair.genshin.module.mihoyo.dto.MihoyoNoteVO;
import com.southair.genshin.module.mihoyo.dto.InventorySyncRequest;
import com.southair.genshin.module.mihoyo.dto.InventorySyncVO;
import com.southair.genshin.security.UserContext;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import javax.validation.Valid;

/**
 * 米游社账号：绑定、实时便笺与签到。
 */
@RestController
@RequestMapping("/api/mihoyo")
public class MihoyoController {

    private final MihoyoService mihoyoService;
    private final MihoyoQrLoginService qrLoginService;

    public MihoyoController(MihoyoService mihoyoService, MihoyoQrLoginService qrLoginService) {
        this.mihoyoService = mihoyoService;
        this.qrLoginService = qrLoginService;
    }

    /** 生成米游社 App 扫码登录二维码 */
    @GetMapping("/qr-login")
    public R<java.util.Map<String, Object>> qrLogin() {
        UserContext.require();
        return R.ok(qrLoginService.create());
    }

    /** 查询扫码状态；确认后直接返回可用的 v1 票据 Cookie */
    @GetMapping("/qr-login/status")
    public R<java.util.Map<String, Object>> qrLoginStatus(@RequestParam String ticket) {
        UserContext.require();
        return R.ok(qrLoginService.status(ticket));
    }

    /** 申请米游社人机验证参数（极验 gt / challenge） */
    @GetMapping("/verification")
    public R<java.util.Map<String, String>> verification(
            @RequestParam(defaultValue = "genshin") String game) {
        return R.ok(mihoyoService.verification(UserContext.require(), game));
    }

    /** 提交极验滑动验证结果，成功后便笺接口会带上 x-rpc-challenge */
    @PostMapping("/verification")
    public R<Void> verify(@RequestBody java.util.Map<String, String> body,
                          @RequestParam(defaultValue = "genshin") String game) {
        mihoyoService.verify(UserContext.require(), game,
                body.get("challenge"), body.get("validate"), body.get("seccode"));
        return R.ok();
    }

    @GetMapping("/binding")
    public R<MihoyoBindingVO> binding(@RequestParam(defaultValue = "genshin") String game) {
        return R.ok(mihoyoService.binding(UserContext.require(), game));
    }

    @PostMapping("/binding")
    public R<MihoyoBindingVO> bind(@Valid @RequestBody MihoyoBindRequest request,
                                   @RequestParam(defaultValue = "genshin") String game) {
        return R.ok(mihoyoService.bind(UserContext.require(), game, request));
    }

    @DeleteMapping("/binding")
    public R<Void> unbind(@RequestParam(defaultValue = "genshin") String game) {
        mihoyoService.unbind(UserContext.require(), game);
        return R.ok();
    }

    @PostMapping("/binding/auto")
    public R<MihoyoBindingVO> auto(@RequestParam(defaultValue = "genshin") String game,
                                   @RequestParam boolean enabled) {
        return R.ok(mihoyoService.setAuto(UserContext.require(), game, enabled));
    }

    @GetMapping("/daily-note")
    public R<MihoyoNoteVO> dailyNote(@RequestParam(defaultValue = "genshin") String game,
                                     @RequestParam(defaultValue = "false") boolean force) {
        return R.ok(mihoyoService.note(UserContext.require(), game, force));
    }

    @PostMapping("/check-in")
    public R<MihoyoCheckInVO> checkIn(@RequestParam(defaultValue = "genshin") String game) {
        return R.ok(mihoyoService.checkIn(UserContext.require(), game));
    }

    @PostMapping("/inventory-sync")
    public R<InventorySyncVO> syncInventory(@RequestBody InventorySyncRequest request,
                                            @RequestParam(defaultValue = "genshin") String game) {
        return R.ok(mihoyoService.syncInventory(UserContext.require(), game, request));
    }

    @GetMapping("/achievements")
    public R<com.fasterxml.jackson.databind.JsonNode> achievements(
            @RequestParam(defaultValue = "genshin") String game,
            @RequestParam(defaultValue = "false") boolean force) {
        return R.ok(mihoyoService.achievements(UserContext.require(), game, force));
    }

    @GetMapping("/characters")
    public R<com.fasterxml.jackson.databind.JsonNode> characters(
            @RequestParam(defaultValue = "genshin") String game,
            @RequestParam(defaultValue = "false") boolean force) {
        return R.ok(mihoyoService.characters(UserContext.require(), game, force));
    }

    @GetMapping("/character-detail")
    public R<com.fasterxml.jackson.databind.JsonNode> characterDetail(
            @RequestParam long avatarId,
            @RequestParam(defaultValue = "genshin") String game,
            @RequestParam(defaultValue = "false") boolean force) {
        return R.ok(mihoyoService.characterDetail(UserContext.require(), game, avatarId, force));
    }
}
