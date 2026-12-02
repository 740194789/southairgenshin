package com.southair.genshin.module.mihoyo;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 自动签到调度：程序运行期间定期检查已开启自动签到的账号。
 *
 * <p>桌面版服务只在程序打开时运行，因此无法像服务器一样常驻；
 * 启动 1 分钟后会先检查一次，之后按配置间隔重复。</p>
 */
@Component
public class MihoyoCheckInScheduler {

    private final MihoyoService mihoyoService;

    public MihoyoCheckInScheduler(MihoyoService mihoyoService) {
        this.mihoyoService = mihoyoService;
    }

    @Scheduled(initialDelayString = "${app.mihoyo.auto-check-initial-delay-ms:60000}",
            fixedDelayString = "${app.mihoyo.auto-check-interval-ms:7200000}")
    public void checkInDueAccounts() {
        mihoyoService.autoCheckInDue();
    }
}
