package com.southair.genshin.module.ocr;

import com.southair.genshin.common.BusinessException;
import com.southair.genshin.module.ocr.dto.OcrEngineStatus;
import com.southair.genshin.module.ocr.dto.OcrRawResult;
import com.southair.genshin.module.ocr.dto.OcrResourceResult;
import com.southair.genshin.module.ocr.dto.OcrWishResult;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 图像识别服务：负责引擎调度、输入校验与结果解析。
 */
@Service
public class OcrService {

    public static final String ENGINE_TESSERACT = "tesseract";
    public static final String ENGINE_BROWSER = "browser";

    /** 单张图片上限，避免过大请求拖垮服务 */
    private static final long MAX_BYTES = 8L * 1024 * 1024;

    private static final Set<String> ALLOWED_TYPES = new HashSet<>(Arrays.asList(
            "image/png", "image/jpeg", "image/jpg", "image/webp", "image/bmp", "image/gif"));

    private final TesseractEngine tesseractEngine;
    private final OcrTextParser parser;
    private final OcrResourceParser resourceParser;
    private final ItemIconMatcher itemIconMatcher;
    private final ConstellationRecognizer constellationRecognizer;

    public OcrService(TesseractEngine tesseractEngine, OcrTextParser parser, OcrResourceParser resourceParser,
                      ItemIconMatcher itemIconMatcher, ConstellationRecognizer constellationRecognizer) {
        this.tesseractEngine = tesseractEngine;
        this.parser = parser;
        this.resourceParser = resourceParser;
        this.itemIconMatcher = itemIconMatcher;
        this.constellationRecognizer = constellationRecognizer;
    }

    public OcrEngineStatus status() {
        OcrEngineStatus status = new OcrEngineStatus();
        status.setTesseractAvailable(tesseractEngine.isAvailable());
        status.setTesseractHint(tesseractEngine.getHint());
        status.setBrowserAvailable(true);
        return status;
    }

    public OcrWishResult recognizeWishes(MultipartFile file, String engine, String game) {
        validate(file);
        requireTesseract(engine);
        TesseractEngine.OcrOutput output = recognize(file);
        OcrWishResult result = parser.parseWishes(output.getText(), output.getTsv(), game);
        result.setEngine(ENGINE_TESSERACT);
        return result;
    }

    public OcrResourceResult recognizeResource(MultipartFile file, String engine) {
        validate(file);
        requireTesseract(engine);
        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw new BusinessException("读取图片失败：" + e.getMessage());
        }
        String ext = resolveExtension(file);
        BufferedImage image = readImage(bytes);
        if (image != null) {
            BufferedImage content = trimBlackBorders(image);
            byte[] png = content == null ? null : toPng(content);
            if (png != null) {
                image = content;
                bytes = png;
                ext = ".png";
            }
        }
        TesseractEngine.OcrOutput output = tesseractEngine.recognizeWithTsv(bytes, ext);
        int imageWidth = image == null ? 0 : image.getWidth();
        int imageHeight = image == null ? 0 : image.getHeight();
        OcrResourceResult result = resourceParser.parse(output.getText(), output.getTsv(),
                imageWidth, imageHeight);
        ensureBottomNumbers(image, output.getText(), output.getTsv(), result);
        fillGridItems(bytes, output.getText(), result);
        result.setEngine(ENGINE_TESSERACT);
        return result;
    }

    /**
     * 截图四周的纯黑边（全屏黑边、4:3 窗口上下留白）会让所有按画面比例裁剪 / 定位的逻辑失准，
     * 表现为底栏数字、背包格子整页都识别不到。先裁掉纯黑边再走后续流程。
     *
     * <p>只裁「几乎全黑」的边，并且变化足够大才生效，避免把深色界面本身裁掉。</p>
     */
    private BufferedImage trimBlackBorders(BufferedImage image) {
        int width = image.getWidth();
        int height = image.getHeight();
        if (width < 64 || height < 64) {
            return null;
        }
        int top = 0;
        while (top < height / 3 && isBlackRow(image, top)) {
            top++;
        }
        int bottom = height - 1;
        while (bottom > height * 2 / 3 && isBlackRow(image, bottom)) {
            bottom--;
        }
        int left = 0;
        while (left < width / 3 && isBlackColumn(image, left, top, bottom)) {
            left++;
        }
        int right = width - 1;
        while (right > width * 2 / 3 && isBlackColumn(image, right, top, bottom)) {
            right--;
        }
        int vertical = top + (height - 1 - bottom);
        int horizontal = left + (width - 1 - right);
        if (vertical < height * 0.03 && horizontal < width * 0.03) {
            return null;
        }
        if (bottom - top < height / 2 || right - left < width / 2) {
            return null;
        }
        return image.getSubimage(left, top, right - left + 1, bottom - top + 1);
    }

    private boolean isBlackRow(BufferedImage image, int y) {
        int width = image.getWidth();
        int step = Math.max(1, width / 160);
        int dark = 0;
        int total = 0;
        for (int x = 0; x < width; x += step) {
            total++;
            if (luminance(image.getRGB(x, y)) <= 12) {
                dark++;
            }
        }
        return total > 0 && dark >= total * 0.98;
    }

    private boolean isBlackColumn(BufferedImage image, int x, int top, int bottom) {
        int step = Math.max(1, (bottom - top) / 160);
        int dark = 0;
        int total = 0;
        for (int y = top; y <= bottom; y += step) {
            total++;
            if (luminance(image.getRGB(x, y)) <= 12) {
                dark++;
            }
        }
        return total > 0 && dark >= total * 0.98;
    }

    private int luminance(int rgb) {
        int r = (rgb >> 16) & 0xFF;
        int g = (rgb >> 8) & 0xFF;
        int b = rgb & 0xFF;
        return (int) (r * 0.299 + g * 0.587 + b * 0.114);
    }

    /**
     * 底栏的原石 / 摩拉是画面里字号最小、最容易丢位的两个数字，整页识别经常把它们和图标
     * 并成一个词（如「✦9195」被读成「995」「495」）。这里按整页 TSV 给出的数字框重新紧裁剪、
     * 放大后用数字白名单 + 单行模式识别两次（原图 / 二值化）取一致结果，整页读法只作兜底。
     */
    private void ensureBottomNumbers(BufferedImage image, String text, String tsv, OcrResourceResult result) {
        if (image == null) {
            return;
        }
        Long primogems = null;
        Long mora = null;
        List<int[]> candidates = resourceParser.bottomNumberCandidates(tsv, image.getWidth(),
                image.getHeight());
        if (candidates.size() >= 2) {
            primogems = readBarNumber(image, candidates.get(0));
            mora = readBarNumber(image, candidates.get(1));
        } else if (candidates.size() == 1) {
            // 只读到一个数字时按位置判断归属，避免另一侧缺失导致这一侧也被丢掉；
            // 只在背包页这样做，免得把其它界面的日志数字当成资源
            String compact = text == null ? "" : text.replaceAll("\\s+", "");
            boolean bagPage = compact.contains("贵重道具") || compact.contains("养成道具")
                    || compact.contains("圣遗物") || compact.contains("背包");
            int[] box = candidates.get(0);
            Long value = bagPage ? readBarNumber(image, box) : null;
            int centerX = box[0] + box[2] / 2;
            if (value != null) {
                if (centerX <= image.getWidth() * 0.145) {
                    primogems = value;
                } else if (centerX >= image.getWidth() * 0.165) {
                    mora = value;
                }
            }
        }
        if (primogems == null || mora == null) {
            Map<String, Long> recovered = readBottomStrip(image, text);
            if (primogems == null) {
                primogems = recovered.get("primogems");
            }
            if (mora == null) {
                mora = recovered.get("mora");
            }
        }
        if (primogems != null) {
            result.getValues().put("primogems", primogems);
            result.getMissing().remove("primogems");
        }
        if (mora != null) {
            result.getValues().put("mora", mora);
            result.getMissing().remove("mora");
        }
    }

    /** 数字提取：只取最长的一段数字，兼容「i 8」「7 205」这类带噪声的识别结果 */
    private static final Pattern DIGITS_ONLY = Pattern.compile("\\d+");

    /**
     * 紧裁剪单个底栏数字并识别。
     *
     * <p>左右只留 1/3 字高：留太多会把原石 / 摩拉的图标或中间的「+」并进来，
     * 多读出一位（9195 → 49195）。原图与 Otsu 二值化各读一次，两次一致才直接采用。</p>
     */
    private Long readBarNumber(BufferedImage image, int[] box) {
        int height = Math.max(1, box[3]);
        int padY = Math.max(2, height / 3);
        int padX = Math.max(3, height / 3);
        int left = Math.max(0, box[0] - padX);
        int top = Math.max(0, box[1] - padY);
        int right = Math.min(image.getWidth(), box[0] + box[2] + padX);
        int bottom = Math.min(image.getHeight(), box[1] + box[3] + padY);
        if (right - left < 6 || bottom - top < 6) {
            return null;
        }
        BufferedImage crop = image.getSubimage(left, top, right - left, bottom - top);
        Long raw = extractBarNumber(tesseractEngine.recognizeNumber(
                toPng(upscale(crop, 5)), ".png", 7));
        Long otsu = extractBarNumber(tesseractEngine.recognizeNumber(
                toPng(upscale(binarizeOtsu(crop), 5)), ".png", 7));
        return pickNumber(raw, otsu);
    }

    /**
     * 两次读法取舍：一致直接用；只有一次读到时用它；
     * 位数差超过 1 位说明明显是噪声，宁可返回空，避免回填错误数字。
     */
    private Long pickNumber(Long first, Long second) {
        if (first == null) {
            return second;
        }
        if (second == null) {
            return first;
        }
        if (first.equals(second)) {
            return first;
        }
        int firstLength = String.valueOf(first).length();
        int secondLength = String.valueOf(second).length();
        if (Math.abs(firstLength - secondLength) > 1) {
            return null;
        }
        return firstLength >= secondLength ? first : second;
    }

    /** 取文本里最长的一段数字（兼容「i 8」「7 205」这类带噪声的单行结果） */
    private Long extractBarNumber(String text) {
        if (text == null) {
            return null;
        }
        Long best = null;
        int bestLength = 0;
        Matcher matcher = DIGITS_ONLY.matcher(text);
        while (matcher.find()) {
            String digits = matcher.group();
            if (digits.length() > 9 || digits.length() < bestLength) {
                continue;
            }
            try {
                long value = Long.parseLong(digits);
                if (value >= 0 && value <= 999_999_999L) {
                    best = value;
                    bestLength = digits.length();
                }
            } catch (NumberFormatException ignored) {
                // 继续找下一段数字
            }
        }
        return best;
    }

    /**
     * 整页 TSV 完全给不出底栏数字框时的兜底：只对左下角条带做数字白名单识别，
     * 按词框的 x 间距分成两组（原石 / 摩拉），再回到条带上紧裁剪精读。
     *
     * <p>不再用固定比例切刀，也不再要求「两段拼起来等于整条带」——底栏布局随分辨率变化，
     * 固定切刀经常切在数字中间，导致整条兜底失败。</p>
     */
    private Map<String, Long> readBottomStrip(BufferedImage image, String text) {
        Map<String, Long> values = new LinkedHashMap<>();
        int width = image.getWidth();
        int height = image.getHeight();
        if (width < 640) {
            return values;
        }
        String compact = text == null ? "" : text.replaceAll("\\s+", "");
        boolean bagPage = compact.contains("贵重道具") || compact.contains("养成道具")
                || compact.contains("圣遗物") || compact.contains("背包");
        int top = (int) Math.round(height * 0.88);
        int right = (int) Math.round(width * 0.55);
        if (right < 60 || height - top < 16) {
            return values;
        }
        BufferedImage band = image.getSubimage(0, top, right, height - top);
        BufferedImage enlarged = upscale(band, 4);
        byte[] png = toPng(enlarged);
        if (png == null) {
            return values;
        }
        List<int[]> groups = digitGroups(tesseractEngine.recognizeDigitsWithTsv(png, ".png")
                .getTsv(), enlarged.getWidth(), enlarged.getHeight());
        int count = Math.min(2, groups.size());
        for (int i = 0; i < count; i++) {
            int[] box = groups.get(i);
            int[] local = {box[0] / 4, box[1] / 4, box[2] / 4, box[3] / 4};
            Long value = readBarNumber(band, local);
            if (value == null) {
                continue;
            }
            int centerX = local[0] + local[2] / 2;
            String key;
            if (groups.size() >= 2) {
                key = i == 0 ? "primogems" : "mora";
            } else if (!bagPage) {
                continue;
            } else if (centerX <= width * 0.145) {
                key = "primogems";
            } else if (centerX >= width * 0.165) {
                key = "mora";
            } else {
                continue;
            }
            values.put(key, value);
        }
        return values;
    }

    /** 把条带 OCR 得到的数字词按 x 间距并成 1~2 组，返回放大图坐标下的框 */
    private List<int[]> digitGroups(String tsv, int width, int height) {
        List<int[]> boxes = new ArrayList<>();
        List<String> texts = new ArrayList<>();
        if (tsv == null || tsv.trim().isEmpty()) {
            return boxes;
        }
        String[] rows = tsv.split("\\r?\\n");
        for (int i = 1; i < rows.length; i++) {
            String[] cols = rows[i].split("\t", -1);
            if (cols.length < 12) {
                continue;
            }
            String token = cols[11].replaceAll("[^0-9]", "");
            if (token.isEmpty() || token.length() > 9) {
                continue;
            }
            try {
                int left = Integer.parseInt(cols[6].trim());
                int top = Integer.parseInt(cols[7].trim());
                int boxWidth = Integer.parseInt(cols[8].trim());
                int boxHeight = Integer.parseInt(cols[9].trim());
                if (boxHeight < height * 0.01) {
                    continue;
                }
                boxes.add(new int[]{left, top, boxWidth, boxHeight});
                texts.add(token);
            } catch (NumberFormatException ignored) {
                // 非坐标行跳过
            }
        }
        if (boxes.isEmpty()) {
            return boxes;
        }
        Integer[] order = new Integer[boxes.size()];
        for (int i = 0; i < order.length; i++) {
            order[i] = i;
        }
        Arrays.sort(order, (a, b) -> Integer.compare(boxes.get(a)[0], boxes.get(b)[0]));
        List<int[]> groups = new ArrayList<>();
        int groupRight = -1;
        for (int index : order) {
            int[] box = boxes.get(index);
            if (groupRight >= 0 && box[0] - groupRight < width * 0.012) {
                int[] last = groups.get(groups.size() - 1);
                int right = Math.max(last[0] + last[2], box[0] + box[2]);
                int bottom = Math.max(last[1] + last[3], box[1] + box[3]);
                last[0] = Math.min(last[0], box[0]);
                last[1] = Math.min(last[1], box[1]);
                last[2] = right - last[0];
                last[3] = bottom - last[1];
                groupRight = right;
            } else {
                groups.add(new int[]{box[0], box[1], box[2], box[3]});
                groupRight = box[0] + box[2];
            }
        }
        return groups;
    }

    /** Otsu 阈值二值化：底栏是深底浅字，把亮的一侧转成黑字、其余转白 */
    private BufferedImage binarizeOtsu(BufferedImage image) {
        int[][] gray = new int[image.getHeight()][image.getWidth()];
        int[] histogram = new int[256];
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                int value = luminance(image.getRGB(x, y));
                gray[y][x] = value;
                histogram[value]++;
            }
        }
        int total = image.getWidth() * image.getHeight();
        double sum = 0;
        for (int i = 0; i < 256; i++) {
            sum += i * histogram[i];
        }
        double sumBack = 0;
        double weightBack = 0;
        double best = -1;
        int threshold = 127;
        for (int i = 0; i < 256; i++) {
            weightBack += histogram[i];
            if (weightBack == 0) {
                continue;
            }
            double weightForward = total - weightBack;
            if (weightForward == 0) {
                break;
            }
            sumBack += i * histogram[i];
            double meanBack = sumBack / weightBack;
            double meanForward = (sum - sumBack) / weightForward;
            double variance = weightBack * weightForward * (meanBack - meanForward) * (meanBack - meanForward);
            if (variance > best) {
                best = variance;
                threshold = i;
            }
        }
        // 底栏数字是浅色字，Otsu 之后把亮的一侧当笔画，再取反成「白底黑字」
        BufferedImage target = new BufferedImage(image.getWidth(), image.getHeight(),
                BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                target.setRGB(x, y, gray[y][x] >= threshold ? 0x000000 : 0xFFFFFF);
            }
        }
        return target;
    }

    public OcrWishResult parseWishText(String text, String tsv, String game) {
        OcrWishResult result = parser.parseWishes(text, tsv, game);
        result.setEngine(ENGINE_BROWSER);
        return result;
    }

    /**
     * 只做文字 + 坐标识别，具体解析交给前端（出金历史等非原生截图格式）。
     *
     * @param mode {@code history} 走出金历史的二值化预处理；{@code page} 按普通整页识别
     *             （收藏识图用，需要读出左侧菜单「命之座」等正常文字）
     */
    public OcrRawResult recognizeRaw(MultipartFile file, String engine, String mode) {
        validate(file);
        requireTesseract(engine);
        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw new BusinessException("读取图片失败：" + e.getMessage());
        }
        String ext = resolveExtension(file);
        TesseractEngine.OcrOutput output = "page".equalsIgnoreCase(mode)
                ? tesseractEngine.recognizeWithTsv(bytes, ext)
                : tesseractEngine.recognizeHistory(bytes, ext);
        OcrRawResult result = new OcrRawResult();
        result.setEngine(ENGINE_TESSERACT);
        result.setText(output.getText());
        result.setTsv(output.getTsv());
        if ("page".equalsIgnoreCase(mode)) {
            BufferedImage image = readImage(bytes);
            String pageText = output.getText();
            String header = image == null ? null : readHeaderText(image);
            result.setCharacterName(readCharacterName(header));
            result.setWeaponName(readWeaponName(image, header, pageText));
            result.setWeaponRank(readWeaponRank(image, pageText));
            result.setConstellation(readConstellation(image, pageText));
            if (result.getConstellation() != null) {
                result.setConstellationText(readConstellationText(image));
            }
        }
        return result;
    }

    private BufferedImage readImage(byte[] bytes) {
        try {
            return ImageIO.read(new ByteArrayInputStream(bytes));
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    /** 命之座右侧的命座名列表（角色名读不到时用它反查角色） */
    private static final double NODE_LABEL_LEFT = 0.795;
    private static final double NODE_LABEL_RIGHT = 0.990;
    private static final double NODE_LABEL_TOP = 0.080;
    private static final double NODE_LABEL_BOTTOM = 0.920;

    /**
     * 识别命之座界面右侧的 6 个命座名。
     *
     * <p>整页 OCR 基本读不到这些小字，单独裁剪右列后按多行模式识别；
     * 前端会用「命座名 → 角色」表做容错匹配（允许 1 个字的识别误差）。</p>
     */
    private String readConstellationText(BufferedImage image) {
        if (image == null) {
            return null;
        }
        int width = image.getWidth();
        int height = image.getHeight();
        int left = (int) Math.round(width * NODE_LABEL_LEFT);
        int right = (int) Math.round(width * NODE_LABEL_RIGHT);
        int top = (int) Math.round(height * NODE_LABEL_TOP);
        int bottom = (int) Math.round(height * NODE_LABEL_BOTTOM);
        if (right - left < 20 || bottom - top < 40) {
            return null;
        }
        BufferedImage crop = image.getSubimage(left, top, right - left, bottom - top);
        // 面板上的小字是白字 + 发光描边，先转成「白底黑字」再识别，命中率高很多
        byte[] png = toPng(binarize(upscale(crop, 3), LABEL_TEXT_THRESHOLD, false));
        if (png == null) {
            return null;
        }
        String text = tesseractEngine.recognizeBlock(png, ".png", tesseractEngine.getChineseLanguage());
        return StringUtils.hasText(text) ? text : null;
    }

    /**
     * 命之座界面没有「命座 N」这样的文字，改成数右侧 6 个节点的白色锁。
     * 只有普通整页识别（收藏识图）才尝试，出金历史不会走这里。
     *
     * <p>先用整页文字确认当前是角色面板：背包 / 其它界面的网格行也可能被当成 6 个节点。
     * 角色详情左侧一定有「属性 + 武器/天赋/圣遗物」菜单，背包只有页签没有「属性」，
     * 据此避免在背包截图上误数出满命；「命座」可能被读成「命怀座」，按「命 + 座」判断。</p>
     */
    private Integer readConstellation(BufferedImage image, String text) {
        String compact = text == null ? "" : text.replaceAll("\\s+", "");
        boolean detailPage = (compact.contains("属性")
                && (compact.contains("武器") || compact.contains("天赋") || compact.contains("圣遗物")))
                || (compact.contains("命") && compact.contains("座"));
        if (!detailPage) {
            return null;
        }
        try {
            return constellationRecognizer.recognize(image);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** 左上角名称区域（元素 / 角色名，武器详情页则是武器名）占整图的比例；
     *  左边界跳过最左侧的元素图标，右边界避开右侧队伍头像栏与 Q 键；
     *  上下边界覆盖「带窗口标题栏」和「只截游戏画面」两种截图（标题文字在 0.05–0.10 高度之间） */
    private static final double HEADER_LEFT = 0.075;
    private static final double HEADER_RIGHT = 0.235;
    private static final double HEADER_TOP = 0.040;
    private static final double HEADER_BOTTOM = 0.110;
    /** 左上角标题的白字阈值：高于该亮度视为文字 */
    private static final int HEADER_WHITE_THRESHOLD = 150;
    /** 角色标题是金色字：亮度下限 + 金色判定（红高、蓝低于绿） */
    private static final int HEADER_GOLD_THRESHOLD = 120;
    /** 命座名列表是偏灰的白字，亮度比标题低，阈值要降下来 */
    private static final int LABEL_TEXT_THRESHOLD = 120;
    /** 七种元素关键字，用于判断标题左侧是不是元素前缀 */
    private static final String ELEMENT_CHARS = "水火冰雷风岩草";

    /** 武器详情页右侧面板的标题区（武器名大字号），左上角标题读不到时用它兜底 */
    private static final double PANEL_LEFT = 0.700;
    private static final double PANEL_RIGHT = 0.985;
    private static final double PANEL_TOP = 0.145;
    private static final double PANEL_BOTTOM = 0.200;
    /** 精炼等级那一行（「精炼N阶」），整页 OCR 常和左侧菜单文字粘连，单独裁剪识别 */
    private static final double REFINE_LEFT = 0.700;
    private static final double REFINE_RIGHT = 0.900;
    private static final double REFINE_TOP = 0.448;
    private static final double REFINE_BOTTOM = 0.484;
    /** 武器类型前缀：武器详情页左上角是「法器 / 四风原典」这种格式 */
    private static final String[] WEAPON_TYPES = {"单手剑", "双手剑", "长柄武器", "法器", "弓"};
    /** 精炼等级：面板上写作「精炼1阶」 */
    private static final Pattern REFINEMENT = Pattern.compile("精炼[^0-9一二三四五]{0,8}([0-9一二三四五])");

    /**
     * 识别左上角标题（元素 / 角色名，或武器类型 / 武器名）。
     *
     * <p>直接放大识别优先；武器页的白字在橙色面板上对比度较低，直接识别可能只吐出噪声，
     * 此时再二值化成「浅底深字」重试一次。</p>
     *
     * @return 原始标题文本；两种方式都读不出中文时返回 null
     */
    private String readHeaderText(BufferedImage image) {
        if (image == null) {
            return null;
        }
        int width = image.getWidth();
        int height = image.getHeight();
        int left = (int) Math.round(width * HEADER_LEFT);
        int right = (int) Math.round(width * HEADER_RIGHT);
        int top = (int) Math.round(height * HEADER_TOP);
        int bottom = (int) Math.round(height * HEADER_BOTTOM);
        if (right - left < 20 || bottom - top < 10) {
            return null;
        }
        BufferedImage crop = image.getSubimage(left, top, right - left, bottom - top);
        BufferedImage enlarged = upscale(crop, 4);
        String lang = tesseractEngine.getChineseLanguage();
        String raw = tesseractEngine.recognizeLine(toPng(enlarged), ".png", lang);
        String white = tesseractEngine.recognizeLine(toPng(binarize(enlarged, HEADER_WHITE_THRESHOLD, false)), ".png", lang);
        // 角色标题是金色字，白字阈值会把它当成背景；按金色像素二值化后识别率最高
        String gold = tesseractEngine.recognizeLine(toPng(binarize(enlarged, HEADER_GOLD_THRESHOLD, true)), ".png", lang);
        return pickHeaderText(raw, white, gold);
    }

    /**
     * 从三种识别结果里挑最像标题的一条：优先含「元素」（角色），其次「X / 名字」结构，
     * 再次武器类型前缀。
     *
     * <p>同分时保留靠前的候选：原图直接识别的笔画最完整（二值化容易丢细笔画，
     * 出现「刻晴 → 刻普」「七七 → 七七国国」这类误差），只在原图结果明显不是标题时才用二值化结果。</p>
     */
    private String pickHeaderText(String raw, String white, String gold) {
        String best = null;
        int bestScore = 0;
        for (String candidate : new String[]{raw, white, gold}) {
            int score = headerScore(candidate);
            if (score > bestScore) {
                bestScore = score;
                best = candidate;
            }
        }
        if (best != null) {
            return best;
        }
        for (String candidate : new String[]{raw, white, gold}) {
            if (extractHeaderName(candidate) != null) {
                return candidate;
            }
        }
        return raw;
    }

    private int headerScore(String text) {
        String compact = text == null ? "" : text.replaceAll("\\s+", "");
        if (compact.isEmpty()) {
            return 0;
        }
        if (compact.contains("元素")) {
            return 3;
        }
        if (looksLikeElementHeader(compact)) {
            return 2;
        }
        for (String type : WEAPON_TYPES) {
            if (compact.contains(type)) {
                return 2;
            }
        }
        return extractHeaderName(text) != null ? 1 : 0;
    }

    /**
     * 角色名：标题必须是「X元素 / 名字」格式；武器页标题里没有「元素」，不会被当成角色。
     * 「元素」两个字可能被识别错（如「元泰」），所以左侧出现七种元素之一 + 斜杠也算角色标题。
     *
     * @return 清理后的角色名；不是角色详情页时返回 null
     */
    private String readCharacterName(String header) {
        if (header == null) {
            return null;
        }
        String compact = header.replaceAll("\\s+", "");
        return compact.contains("元素") || looksLikeElementHeader(compact) ? extractHeaderName(header) : null;
    }

    /** 斜杠左侧出现元素字（水/火/冰/雷/风/岩/草）时视为角色标题 */
    private boolean looksLikeElementHeader(String compact) {
        int slash = compact.lastIndexOf('/');
        if (slash < 0) {
            return false;
        }
        String prefix = compact.substring(0, slash);
        for (int i = 0; i < prefix.length(); i++) {
            if (ELEMENT_CHARS.indexOf(prefix.charAt(i)) >= 0) {
                return true;
            }
        }
        return false;
    }

    /**
     * 武器名：左上角标题含武器类型前缀，或整页文字是武器详情（有「精炼」与基础攻击力）。
     * 标题读不出时用右侧面板的大标题兜底。
     */
    private String readWeaponName(BufferedImage image, String header, String pageText) {
        String compactHeader = header == null ? "" : header.replaceAll("\\s+", "");
        boolean typeHeader = false;
        for (String type : WEAPON_TYPES) {
            if (compactHeader.contains(type)) {
                typeHeader = true;
                break;
            }
        }
        String compactPage = pageText == null ? "" : pageText.replaceAll("\\s+", "");
        boolean detailPage = compactPage.contains("精炼")
                && (compactPage.contains("Lv.") || compactPage.contains("基础攻击力"));
        if (!typeHeader && !detailPage) {
            return null;
        }
        String name = extractHeaderName(header);
        if (name != null && isWeaponType(name)) {
            name = null;
        }
        return name != null ? name : readPanelName(image);
    }

    /** 标题只剩「法器」「弓」这类类型词时不算武器名 */
    private boolean isWeaponType(String name) {
        for (String type : WEAPON_TYPES) {
            if (type.equals(name)) {
                return true;
            }
        }
        return false;
    }

    /** 右侧面板大标题：裁剪后放大，取中文并限制长度 */
    private String readPanelName(BufferedImage image) {
        if (image == null) {
            return null;
        }
        int width = image.getWidth();
        int height = image.getHeight();
        int left = (int) Math.round(width * PANEL_LEFT);
        int right = (int) Math.round(width * PANEL_RIGHT);
        int top = (int) Math.round(height * PANEL_TOP);
        int bottom = (int) Math.round(height * PANEL_BOTTOM);
        if (right - left < 20 || bottom - top < 10) {
            return null;
        }
        BufferedImage crop = image.getSubimage(left, top, right - left, bottom - top);
        String text = tesseractEngine.recognizeLine(toPng(upscale(crop, 4)), ".png",
                tesseractEngine.getChineseLanguage());
        String name = text == null ? "" : text.replaceAll("[^\\u4e00-\\u9fa5]", "");
        if (name.length() > 6) {
            name = name.substring(name.length() - 6);
        }
        return name.isEmpty() ? null : name;
    }

    /** 精炼等级（1-5）：先看整页文字，读不到再单独裁剪右侧面板的「精炼N阶」 */
    private Integer readWeaponRank(BufferedImage image, String pageText) {
        Integer value = parseRefinement(pageText);
        if (value != null) {
            return value;
        }
        if (image == null) {
            return null;
        }
        int width = image.getWidth();
        int height = image.getHeight();
        int left = (int) Math.round(width * REFINE_LEFT);
        int right = (int) Math.round(width * REFINE_RIGHT);
        int top = (int) Math.round(height * REFINE_TOP);
        int bottom = (int) Math.round(height * REFINE_BOTTOM);
        if (right - left < 20 || bottom - top < 8) {
            return null;
        }
        BufferedImage crop = image.getSubimage(left, top, right - left, bottom - top);
        String text = tesseractEngine.recognizeLine(toPng(upscale(crop, 6)), ".png",
                tesseractEngine.getChineseLanguage());
        return parseRefinement(text);
    }

    private Integer parseRefinement(String pageText) {
        if (pageText == null) {
            return null;
        }
        Matcher matcher = REFINEMENT.matcher(pageText.replaceAll("\\s+", ""));
        if (!matcher.find()) {
            return null;
        }
        String digit = matcher.group(1);
        int value;
        int index = "一二三四五".indexOf(digit);
        if (index >= 0) {
            value = index + 1;
        } else {
            try {
                value = Integer.parseInt(digit);
            } catch (NumberFormatException e) {
                return null;
            }
        }
        return value >= 1 && value <= 5 ? value : null;
    }

    /** 深色半透明底上的标题 / 命座名；转成「浅底 + 深色字」更适合 tesseract 识别 */
    private BufferedImage binarize(BufferedImage image, int threshold, boolean goldOnly) {
        BufferedImage target = new BufferedImage(image.getWidth(), image.getHeight(),
                BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                int rgb = image.getRGB(x, y);
                int r = (rgb >> 16) & 0xFF;
                int g = (rgb >> 8) & 0xFF;
                int b = rgb & 0xFF;
                int luminance = (int) (r * 0.299 + g * 0.587 + b * 0.114);
                boolean text = luminance >= threshold;
                if (goldOnly) {
                    text = text && r >= 130 && g >= 100 && b < g;
                }
                target.setRGB(x, y, text ? 0x000000 : 0xFFFFFF);
            }
        }
        return target;
    }

    /**
     * 从「冰元素 / 甘雨」这类标题里取出名称：
     * 去掉元素前缀、斜杠及其左侧内容，再清掉非汉字噪声。
     */
    private String extractHeaderName(String text) {
        if (!StringUtils.hasText(text)) {
            return null;
        }
        String compact = text.replaceAll("\\s+", "")
                .replace('／', '/')
                .replace('｜', '/')
                .replace('|', '/');
        // 空白/无关画面上 tesseract 可能只吐出一个噪声汉字，整行没有斜杠且汉字不足 2 个时视为无效
        if (!compact.contains("/") && compact.replaceAll("[^\\u4e00-\\u9fa5]", "").length() < 2) {
            return null;
        }
        // 元素前缀可能被读错（岩 → 考），按「最多 3 个汉字 + 元素」整段去掉，比固定七种元素更稳
        compact = compact.replaceAll("[\\u4e00-\\u9fa5]{0,3}元素", "");
        compact = compact.replaceAll("元素", "");
        int slash = compact.lastIndexOf('/');
        if (slash >= 0) {
            compact = compact.substring(slash + 1);
        }
        compact = compact.replaceAll("[^\\u4e00-\\u9fa5]", "");
        if (compact.isEmpty()) {
            return null;
        }
        // 极少数截图会把等级等尾部文字一起读入，只保留末尾最多 6 个汉字
        if (compact.length() > 6) {
            compact = compact.substring(compact.length() - 6);
        }
        return compact;
    }

    private void requireTesseract(String engine) {
        String normalized = engine == null ? "" : engine.trim().toLowerCase(Locale.ROOT);
        if (!normalized.isEmpty() && !ENGINE_TESSERACT.equals(normalized)) {
            throw new BusinessException("浏览器识别请在本地完成，仅把文本提交到 /api/ocr/parse");
        }
    }

    private TesseractEngine.OcrOutput recognize(MultipartFile file) {
        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw new BusinessException("读取图片失败：" + e.getMessage());
        }
        return tesseractEngine.recognizeWithTsv(bytes, resolveExtension(file));
    }

    /**
     * 背包格子里的物品没有文字名称，只有图标和数量。
     * 先按图案（颜色分布）定位纠缠之缘 / 相遇之缘、三本经验书或祝圣油膏 / 祝圣精华，再读取命中格子里的数量，
     * 因此不依赖背包排序，物品在任意位置都能识别。
     */
    private void fillGridItems(byte[] bytes, String text, OcrResourceResult result) {
        String compact = text == null ? "" : text.replaceAll("\\s+", "");
        boolean fates = compact.contains("贵重道具");
        boolean books = compact.contains("养成道具");
        boolean artifacts = compact.contains("圣遗物");
        BufferedImage image;
        try {
            image = ImageIO.read(new ByteArrayInputStream(bytes));
        } catch (IOException e) {
            return;
        }
        if (image == null) {
            return;
        }
        String[] keys;
        if (fates && !books && !artifacts) {
            keys = new String[]{ItemIconMatcher.INTERTWINED_FATES, ItemIconMatcher.ACQUAINTED_FATES};
        } else if (books && !fates && !artifacts) {
            keys = new String[]{ItemIconMatcher.HERO_WIT, ItemIconMatcher.ADVENTURER_EXP,
                    ItemIconMatcher.WANDERER_ADVICE};
        } else if (artifacts && !fates && !books) {
            // 圣遗物页底部会混着祝圣油膏 / 祝圣精华，按图标识别数量
            keys = new String[]{ItemIconMatcher.SANCTIFYING_UNCTION, ItemIconMatcher.SANCTIFYING_ESSENCE};
        } else {
            // 标题没识别出来（低分辨率、界面缩放不同）时全部都试，避免整页漏识别
            keys = new String[]{ItemIconMatcher.INTERTWINED_FATES, ItemIconMatcher.ACQUAINTED_FATES,
                    ItemIconMatcher.HERO_WIT, ItemIconMatcher.ADVENTURER_EXP, ItemIconMatcher.WANDERER_ADVICE,
                    ItemIconMatcher.SANCTIFYING_UNCTION, ItemIconMatcher.SANCTIFYING_ESSENCE};
        }
        Map<String, ItemIconMatcher.Match> matches = itemIconMatcher.locate(image, Arrays.asList(keys));
        for (String key : keys) {
            if (result.getValues().containsKey(key)) {
                continue;
            }
            ItemIconMatcher.Match match = matches.get(key);
            if (match == null) {
                continue;
            }
            Long value = readCount(image, match);
            if (value != null) {
                result.getValues().put(key, value);
                result.getMissing().remove(key);
            }
        }
    }

    /**
     * 读取命中图标下方的数量。
     *
     * <p>不依赖固定行距：在图标下方找卡片底部那条「明亮低饱和」的浅色条，数字就在里面。
     * 单次识别很容易多一位或少一位（psm 8 会把 205 读成 88205，二值化会把品质星读成前导 7），
     * 因此用「原图 / 二值化 / 去饱和」多种读法投票，票数相同才取原图读法。</p>
     */
    private Long readCount(BufferedImage image, ItemIconMatcher.Match match) {
        int width = image.getWidth();
        int height = image.getHeight();
        int size = match.getSize();
        int cellWidth = (int) Math.round(size / 0.8);
        int left = Math.max(0, match.getX() + size / 2 - cellWidth / 2);
        int cropWidth = Math.min(cellWidth, width - left);
        if (cropWidth <= 6) {
            return null;
        }
        // 只在本卡片范围内找数量条：卡片行距约为 1.5 倍图标边长，
        // 扫描下界必须小于行距，否则会扫到下一行卡片，读到别格的数量。
        int scanTop = Math.min(height - 5, match.getY() + (int) Math.round(size * 0.45));
        int scanBottom = Math.min(height - 1, match.getY() + (int) Math.round(size * 1.9));
        if (scanBottom - scanTop < 6) {
            return null;
        }
        int[] band = findLightBand(image, left, cropWidth, scanTop, scanBottom);
        if (band == null) {
            return null;
        }
        int top = Math.max(0, band[0] - 4);
        int bottom = Math.min(height, band[1] + 5);
        // 数量居中显示在卡片底部；只取中间一块，避开卡片圆角描边和品质星，
        // 否则 tesseract 会把圆角读成「fos」、把星星读成前导数字
        int bandHeight = bottom - top;
        int insetX = (int) Math.round(cropWidth * 0.19);
        int insetY = (int) Math.round(bandHeight * 0.18);
        int innerWidth = cropWidth - insetX * 2;
        int innerHeight = bandHeight - insetY;
        if (innerWidth < 6 || innerHeight < 6) {
            return null;
        }
        BufferedImage crop = image.getSubimage(left + insetX, top + insetY, innerWidth, innerHeight);
        List<Long> reads = new ArrayList<>();
        // 原图 psm 7：多位数字最稳
        reads.add(longestNumber(tesseractEngine.recognizeDigits(toPng(upscale(crop, 3)), ".png")));
        // 二值化 psm 7：去掉浅色底与残留彩色
        reads.add(longestNumber(tesseractEngine.recognizeNumber(
                toPng(upscale(binarize(crop, 140), 3)), ".png", 7)));
        // 去饱和后 psm 8 / 10：低分辨率下的单数字（8）只有这两档能读出来
        BufferedImage desaturated = desaturate(crop);
        reads.add(longestNumber(tesseractEngine.recognizeDigits(
                toPng(upscale(desaturated, 8)), ".png", 8)));
        reads.add(longestNumber(tesseractEngine.recognizeDigits(
                toPng(upscale(desaturated, 8)), ".png", 10)));
        return voteCount(reads);
    }

    /** 多种读法投票：取票数最多的数值，平票时取靠前的读法（原图 psm 7） */
    private Long voteCount(List<Long> reads) {
        Map<Long, Integer> votes = new LinkedHashMap<>();
        for (Long value : reads) {
            if (value != null) {
                Integer count = votes.get(value);
                votes.put(value, count == null ? 1 : count + 1);
            }
        }
        Long best = null;
        int bestVotes = 0;
        for (Long value : reads) {
            if (value == null) {
                continue;
            }
            int count = votes.get(value);
            if (count > bestVotes) {
                bestVotes = count;
                best = value;
            }
        }
        return best;
    }

    /** 数量只可能是 1~6 位的正整数，过长 / 为 0 的读法直接丢弃 */
    private Long longestNumber(String text) {
        Long value = extractBarNumber(text);
        return value != null && value > 0 && value <= 999_999L ? value : null;
    }

    /** 高饱和像素（金色品质星、元素色）涂白，只留低饱和的数字 */
    private BufferedImage desaturate(BufferedImage image) {
        BufferedImage target = new BufferedImage(image.getWidth(), image.getHeight(),
                BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                int rgb = image.getRGB(x, y);
                int r = (rgb >> 16) & 0xFF;
                int g = (rgb >> 8) & 0xFF;
                int b = rgb & 0xFF;
                int max = Math.max(r, Math.max(g, b));
                int min = Math.min(r, Math.min(g, b));
                target.setRGB(x, y, max - min > 60 ? 0xFFFFFF : rgb);
            }
        }
        return target;
    }

    /**
     * 在指定竖向范围内找卡片底部的浅色条（亮度高、饱和度低）。
     *
     * <p>取「自上而下第一段足够高的浅色条」，也就是紧贴当前图标下方的那一条；
     * 不用最长的一段，避免在某些布局下选中下一行卡片的数量条。</p>
     */
    private int[] findLightBand(BufferedImage image, int left, int cropWidth, int top, int bottom) {
        int xFrom = left + 3;
        int xTo = left + cropWidth - 3;
        if (xTo <= xFrom) {
            return null;
        }
        int start = -1;
        int length = 0;
        for (int y = top; y < bottom; y++) {
            if (isLightRow(image, xFrom, xTo, y)) {
                if (start < 0) {
                    start = y;
                    length = 0;
                }
                length++;
            } else if (start >= 0) {
                if (length >= 6) {
                    return new int[]{start, y - 1};
                }
                start = -1;
            }
        }
        if (start >= 0 && length >= 6) {
            return new int[]{start, bottom - 1};
        }
        return null;
    }

    private boolean isLightRow(BufferedImage image, int xFrom, int xTo, int y) {
        int light = 0;
        int total = 0;
        for (int x = xFrom; x < xTo; x++) {
            int rgb = image.getRGB(x, y);
            int r = (rgb >> 16) & 0xFF;
            int g = (rgb >> 8) & 0xFF;
            int b = rgb & 0xFF;
            int luminance = (int) (r * 0.299 + g * 0.587 + b * 0.114);
            float[] hsb = java.awt.Color.RGBtoHSB(r, g, b, null);
            total++;
            if (luminance > 185 && hsb[1] < 0.22) {
                light++;
            }
        }
        return total > 0 && light > total * 0.55;
    }

    /** 按亮度阈值二值化，去掉浅色底与金色品质星，只留下深色数字 */
    private BufferedImage binarize(BufferedImage image, int threshold) {
        BufferedImage target = new BufferedImage(image.getWidth(), image.getHeight(),
                BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                int rgb = image.getRGB(x, y);
                int r = (rgb >> 16) & 0xFF;
                int g = (rgb >> 8) & 0xFF;
                int b = rgb & 0xFF;
                int luminance = (int) (r * 0.299 + g * 0.587 + b * 0.114);
                target.setRGB(x, y, luminance < threshold ? 0x000000 : 0xFFFFFF);
            }
        }
        return target;
    }

    private BufferedImage upscale(BufferedImage image, int factor) {
        BufferedImage target = new BufferedImage(image.getWidth() * factor, image.getHeight() * factor,
                BufferedImage.TYPE_INT_RGB);
        java.awt.Graphics2D g = target.createGraphics();
        g.setRenderingHint(java.awt.RenderingHints.KEY_INTERPOLATION,
                java.awt.RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.drawImage(image, 0, 0, target.getWidth(), target.getHeight(), null);
        g.dispose();
        return target;
    }

    private byte[] toPng(BufferedImage image) {
        try {
            ByteArrayOutputStream stream = new ByteArrayOutputStream();
            ImageIO.write(image, "png", stream);
            return stream.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    private void validate(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new BusinessException("请先选择一张截图");
        }
        if (file.getSize() > MAX_BYTES) {
            throw new BusinessException("图片不能超过 8MB");
        }
        String mime = resolveMime(file);
        String name = file.getOriginalFilename();
        boolean byType = ALLOWED_TYPES.contains(mime);
        boolean byName = name != null && name.toLowerCase(Locale.ROOT).matches(".*\\.(png|jpg|jpeg|webp|bmp|gif)$");
        if (!byType && !byName) {
            throw new BusinessException("仅支持 PNG / JPG / WEBP / BMP / GIF 格式的图片");
        }
    }

    private String resolveMime(MultipartFile file) {
        String contentType = file.getContentType();
        if (StringUtils.hasText(contentType) && contentType.startsWith("image/")) {
            return contentType.toLowerCase(Locale.ROOT);
        }
        String ext = resolveExtension(file);
        switch (ext) {
            case ".jpg":
            case ".jpeg":
                return "image/jpeg";
            case ".webp":
                return "image/webp";
            case ".bmp":
                return "image/bmp";
            case ".gif":
                return "image/gif";
            default:
                return "image/png";
        }
    }

    private String resolveExtension(MultipartFile file) {
        String name = file.getOriginalFilename();
        if (name != null) {
            int dot = name.lastIndexOf('.');
            if (dot >= 0 && dot < name.length() - 1) {
                String ext = name.substring(dot).toLowerCase(Locale.ROOT);
                if (ext.length() <= 5) {
                    return ext;
                }
            }
        }
        String mime = file.getContentType();
        if (mime != null) {
            switch (mime.toLowerCase(Locale.ROOT)) {
                case "image/jpeg":
                    return ".jpg";
                case "image/webp":
                    return ".webp";
                case "image/bmp":
                    return ".bmp";
                case "image/gif":
                    return ".gif";
                default:
                    break;
            }
        }
        return ".png";
    }
}
