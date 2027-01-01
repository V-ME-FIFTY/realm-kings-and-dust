# 随行伙伴美术来源

本目录的 16 张 WebP 动作图取自 [hunmer/aboutme-pets](https://github.com/hunmer/aboutme-pets/tree/df864c0c7db75857854740b301f6677e50d0b29c)，版本 `df864c0c7db75857854740b301f6677e50d0b29c`。各动作均保留原始的 120 帧和每秒 12 帧的播放速度。未引入上游音频。

| 本地目录 | 上游目录 | idle | think | happy | danger |
| --- | --- | --- | --- | --- | --- |
| gemini | pets/gemini/spritesheet | 待机呼吸休闲 | 工作状态-思考冒泡 | 点击回应-开心跃动 | 点击回应-傲娇生气 |
| openai | pets/gpt/spritesheet | 待机呼吸休闲 | 思考冒泡 | 开心跃动 | 傲娇生气 |
| deepseek | pets/dsh/spritesheet | 待机呼吸休闲 | 工作状态-思考冒泡 | 点击回应-开心跃动 | 点击回应-傲娇生气 |
| claude | pets/claude/spritesheet | 待机呼吸休闲 | 工作状态-思考冒泡 | 点击回应-开心跃动 | 点击回应-傲娇生气 |

## 署名和使用条件

* Gemini、GPT 和 Claude 的角色立绘来自 [lokicorvus/crosspet](https://github.com/lokicorvus/crosspet)，动作由 [hunmer/aboutme-pets](https://github.com/hunmer/aboutme-pets) 生成。对应的改版动作图按 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans) 共享，须署名、非商业性使用、相同方式共享。
* DeepSeek 蓝毛小女仆素材来自 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)，由 hunmer 转制成精灵图。禁止商用，公开发布二次创作须署名上游仓库。代码的 MIT 许可不覆盖该美术素材。
* 详见[上游来源与许可说明](https://github.com/hunmer/aboutme-pets/blob/df864c0c7db75857854740b301f6677e50d0b29c/README.md#来源与许可)。本目录 `expressions/` 下的三张 GPT 龙娘表情 JPG 由用户另行提供，独立于以上两个素材来源。

## 本地改动

上游动作文件名见表格，加 `.webp` 后缀。本地按服务商和动作重命名，保留透明通道、8 列 15 行排列。为减小手机端解码内存，每帧从 640×360 的画布中取 360×360 的主体区域，再等比缩至 240×240，重新编码为 WebP。裁剪区域从左侧第 140 像素起算（坐标从零开始），GPT 和 Gemini 的思考动作分别从第 118 和 130 像素起算以保留气泡。使用 sharp 0.35.6，质量 85，透明通道质量 90，effort 3，smartSubsample 开启。
