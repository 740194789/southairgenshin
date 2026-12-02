package com.southair.genshin.module.mihoyo;

import com.southair.genshin.common.BusinessException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;

/**
 * 米游社 Cookie 的本地加密存储。
 *
 * <p>Cookie 属于账号凭证，不能明文落库，也不能通过接口回传给前端。
 * 这里用 JWT 密钥派生 AES-256 密钥，采用 AES/GCM 加密；密钥变化后旧密文
 * 无法解密，需要重新绑定，属于预期行为。</p>
 */
@Component
public class MihoyoAuthCipher {

    private static final int IV_LENGTH = 12;
    private static final int TAG_BITS = 128;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final SecretKeySpec key;

    public MihoyoAuthCipher(@Value("${app.jwt.secret:}") String secret) {
        if (secret == null || secret.trim().length() < 32) {
            throw new IllegalStateException("米游社凭证加密需要 SA_JWT_SECRET（至少 32 个字符）");
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest((secret.trim() + "|southair-mihoyo-v1").getBytes(StandardCharsets.UTF_8));
            this.key = new SecretKeySpec(digest, "AES");
        } catch (Exception e) {
            throw new IllegalStateException("米游社凭证加密组件初始化失败", e);
        }
    }

    public String encrypt(String plainText) {
        try {
            byte[] iv = new byte[IV_LENGTH];
            RANDOM.nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            byte[] encrypted = cipher.doFinal(plainText.getBytes(StandardCharsets.UTF_8));
            byte[] packed = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, packed, 0, iv.length);
            System.arraycopy(encrypted, 0, packed, iv.length, encrypted.length);
            return Base64.getEncoder().encodeToString(packed);
        } catch (Exception e) {
            throw new BusinessException(500, "保存米游社凭证失败");
        }
    }

    public String decrypt(String cipherText) {
        if (cipherText == null || cipherText.trim().isEmpty()) {
            throw new BusinessException("没有找到已保存的米游社凭证，请重新绑定");
        }
        try {
            byte[] packed = Base64.getDecoder().decode(cipherText);
            if (packed.length <= IV_LENGTH) {
                throw new IllegalArgumentException("cipher too short");
            }
            byte[] iv = new byte[IV_LENGTH];
            byte[] encrypted = new byte[packed.length - IV_LENGTH];
            System.arraycopy(packed, 0, iv, 0, IV_LENGTH);
            System.arraycopy(packed, IV_LENGTH, encrypted, 0, encrypted.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
        } catch (Exception e) {
            throw new BusinessException("米游社凭证无法解密（密钥可能已更换），请重新绑定");
        }
    }
}
