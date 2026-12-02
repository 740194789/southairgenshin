package com.southair.genshin.module.mihoyo;

/**
 * 米游社接口返回的业务错误，携带 retcode 方便上层转换提示。
 */
public class MihoyoApiException extends RuntimeException {

    private static final long serialVersionUID = 1L;

    private final int retcode;

    public MihoyoApiException(int retcode, String message) {
        super(message);
        this.retcode = retcode;
    }

    public int getRetcode() {
        return retcode;
    }
}
