"""Build the bilingual 108-second film from genuine 0.2.0 application captures.

Manual asset task: Python + Pillow and ffmpeg are required. Normal site builds
serve the committed MP4 files and do not require these tools. Screenshots are
not retouched; all instructional type is outside the captured application.
"""
from pathlib import Path
import json
import subprocess
import tempfile
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1]
media = root / 'public/media'
shots = root / 'public/images/workflow'
images = root / 'public/images'
media.mkdir(exist_ok=True)
font_file = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf'
paper, ink, red, muted, line = '#f5f0e6', '#252321', '#b13d2c', '#726d64', '#b6aea0'
font = lambda size: ImageFont.truetype(font_file, size)
scenes = {
 'zh': [
  ('spaces/overview.webp', '一篇询价稿，怎么审？', '解压空间示例，把三个子文件夹分别添加为空间。\n\n这次打开「双语审阅」，一起改一封写得太笼统的询价。', '文章保留在本地文件夹。阅读无需 AI 密钥。'),
  ('spaces/switcher.webp', '从左上角回到项目', '点左上角的空间名称。\n\n从「日常草稿」切回「双语审阅」，继续读上次的文章。', '本例给演示文件夹取了容易辨认的空间名称。'),
  ('spaces/window-main.webp', '先读原稿', '打开 A clearer product inquiry，点「对照」。\n\n原文只说「告诉供应商你的需求」。具体要告诉对方什么？', '第一次打开文章，MD Duck 会记住本次内容。'),
  ('spaces/window-reference.webp', '把参考文章放在旁边', '按住 ⌘ 或 Ctrl，点击侧栏的 State size and quantity。\n\n新窗口会收起侧栏。把它与原稿并排，看看遗漏了哪些信息。', '在 Mac 上用 ⌘，在 Windows 上用 Ctrl。'),
  ('workflow/pairing-before-v02.jpg', '两边的段落对应吗？', '回到询价稿，点「已锁定对齐」。\n\n原稿和译文的 8 个区块一一对应。', '结构对齐后，译文是否准确仍需自己读。'),
  ('workflow/selection-v02.jpg', '选中那句空话', '框选原句，复制或截图。\n\n写下要求「加上产品、尺寸、数量、收货城市和日期。未知信息留空，同步中文译文。」', '需要先记下来？点选区下的「批注」。'),
  ('spaces/ai-handoff.webp', '发给常用的 AI', '点「交给 AI」，打开「其他 AI 的空间说明」。\n\n复制说明，加上原句和要求。若 AI 只能聊天，把结果自己保存回原文件。', '复制你自己的说明。AI 仍需文件访问权限。'),
  ('spaces/codex-task.webp', '也可用本地 Codex', '先在本机安装并登录 Codex CLI。\n\n选好引擎，核对工作目录，勾选「带上当前文章」，再填写要求。', '演示只填写了要求，未提交任务。'),
  ('workflow/read-after-v02.jpg', '找到刚保存的稿子', '原稿和译文保存后，阅读器自动更新。\n\n在侧栏点「有改动」，找到这篇稿子。', '本次演示把准备好的改稿写回了练习文件夹。'),
  ('workflow/change-review-v02.jpg', '现在写具体了吗？', '点标题下的「2 处改动」。\n\n左边是上次确认的原句，右边是新稿。现在已经列出产品、尺寸和数量。', '打开文章不会清除改动提示。'),
  ('workflow/compare-translation-v02.jpg', '再看译文', '点向下箭头，核对第二处改动。\n\n收货城市和期望日期是否译全？还没确定的信息有没有被写成承诺？', '两处都检查过，再点「标为已查看」。'),
  ('workflow/reviewed-v02.jpg', '审完，原稿留在本地', '侧栏的改动提示已经消失。\n\n要发布时，用自己的后台或有权限的 AI。预览确认后，留好原稿。', '已查看仅更新比较起点。本次演示未发布。'),
 ],
 'en': [
  ('spaces/overview.webp', 'Review an inquiry', 'Unzip the spaces sample. Add each of its three folders as a space.\n\nOpen Bilingual review to improve a vague product inquiry.', 'Your files stay on disk. Reading needs no AI key.'),
  ('spaces/switcher.webp', 'Return to a project', 'Click the space name at the top left.\n\nSwitch from Everyday drafts to Bilingual review and pick up where you left off.', 'You can name each space without renaming its folder.'),
  ('spaces/window-main.webp', 'Read the draft', 'Open A clearer product inquiry and choose Side by side.\n\n“Tell the supplier what you need.” What should the buyer include?', 'Opening a draft for the first time gives you a starting point for comparison.'),
  ('spaces/window-reference.webp', 'Keep a reference open', 'Hold ⌘ or Ctrl and click State size and quantity in the sidebar.\n\nPlace this new window beside your draft. What did the writer miss?', 'Use ⌘ on Mac or Ctrl on Windows. The reference opens with its sidebar hidden.'),
  ('workflow/pairing-before-v02.jpg', 'Check the pairing', 'Back in the inquiry, choose Locked alignment beneath the title.\n\nThe original and translation have eight matching blocks each.', 'Check the meaning yourself once the structure lines up.'),
  ('workflow/selection-v02.jpg', 'Select the vague line', 'Copy the sentence or take a screenshot.\n\n“Add product, size, quantity, delivery city and date. Leave unknowns blank. Update the translation.”', 'Choose Note under the selection to save your feedback for later.'),
  ('spaces/ai-handoff.webp', 'Ask your usual AI', 'Under Give to AI, choose Instructions for other AI.\n\nPaste the instructions, sentence and request into your chat. Save the response yourself if needed.', 'Copy your own instructions. A file path alone grants no access.'),
  ('spaces/codex-task.webp', 'Or use local Codex', 'Install Codex CLI and sign in on this computer.\n\nChoose the engine, check the folder, select Include current article and enter your request.', 'The recording shows an unsent request. No AI task ran.'),
  ('workflow/read-after-v02.jpg', 'Find the saved draft', 'Save both files in place. MD Duck refreshes the text.\n\nSelect Updated in the sidebar to find the revised article.', 'The demo saves a prepared revision in the practice folder.'),
  ('workflow/change-review-v02.jpg', 'Is the request clearer?', 'Choose “2 changes” below the title.\n\nCompare the last confirmed text on the left with the revision on the right. It now lists product, size and quantity.', 'Opening the article keeps the change flag in place.'),
  ('workflow/compare-translation-v02.jpg', 'Check the translation', 'Use the down arrow to see the next change.\n\nAre the delivery city and preferred date included? Did any unknown detail become a promise?', 'After checking both changes, choose Mark as viewed.'),
  ('workflow/reviewed-v02.jpg', 'Keep your local copy', 'The change flag has cleared.\n\nIf you want to publish, use your own CMS or an authorized AI. Check the preview and keep your local files.', 'Mark as viewed resets the comparison point. No article was published.'),
 ]
}

def wrap(draw, value, face, width):
    # Preserve words in English and allow CJK to wrap at individual characters.
    import re
    result = []
    for paragraph in value.split('\n'):
        # Keep closing punctuation attached to the last word or CJK character.
        tokens = re.findall(r'[「“]?(?:[A-Za-z0-9][A-Za-z0-9/_.-]*|.)[」”，。？！?.!,]* *', paragraph)
        current = ''
        for token in tokens:
            if current and draw.textlength((current + token).rstrip(), font=face) > width:
                result.append(current.rstrip()); current = token.lstrip()
            else:
                current += token
        result.append(current.rstrip())
    return result

def paragraph(draw, value, x, y, size, width, fill=ink, gap=1.45):
    face = font(size)
    for row in wrap(draw, value, face, width):
        draw.text((x, y), row, font=face, fill=fill)
        y += round(size * gap)
    return y

def timestamp(second):
    return f'{second // 3600:02}:{second // 60 % 60:02}:{second % 60:02}.000'

manifest = {}
with tempfile.TemporaryDirectory(prefix='mdduck-film-') as temporary:
    work = Path(temporary)
    for lang, parts in scenes.items():
        assert len(parts) == 12
        assert [part[0] for part in parts] == [part[0] for part in scenes['zh']]
        entries, transcript, vtt = [], [], ['WEBVTT', '']
        for i, (image_name, title, body, foot) in enumerate(parts):
            frame = Image.new('RGB', (1920, 1080), paper)
            draw = ImageDraw.Draw(frame)
            draw.text((56, 36), 'MD DUCK  /  '+('从本地草稿到双语复核' if lang == 'zh' else 'LOCAL FILES. CAREFUL REVIEW.'), font=font(26), fill=red)
            draw.text((1760, 36), f'{i + 1:02} / 12', font=font(25), fill=muted)
            draw.line((56, 89, 1864, 89), fill=line, width=1)
            image_path = images / image_name
            if lang == 'en':
                image_path = image_path.with_stem(image_path.stem + '-en')
            screenshot = Image.open(image_path).convert('RGB')
            screenshot.thumbnail((1250, 818), Image.Resampling.LANCZOS)
            x, y = 56 + (1250 - screenshot.width) // 2, 141 + (818 - screenshot.height) // 2
            frame.paste(screenshot, (x, y))
            draw.rectangle((x-1, y-1, x+screenshot.width, y+screenshot.height), outline=line)
            draw.text((56, 973), 'Mac · 0.2.0 · '+('真实阅读器截图，步骤编排演示' if lang == 'zh' else 'Actual reader captures, arranged as a walkthrough'), font=font(22), fill=muted)
            bottom = paragraph(draw, title, 1360, 132, 43, 495, gap=1.35)
            bottom = paragraph(draw, body, 1360, bottom+38, 29, 495, gap=1.5)
            if bottom > 870: raise ValueError(f'Caption too long: {lang} {i} {bottom}')
            draw.line((1360, 900, 1864, 900), fill=line, width=1)
            foot_end = paragraph(draw, foot, 1360, 918, 22, 495, fill=muted, gap=1.35)
            if foot_end > 1040: raise ValueError(f'Footnote too long: {lang} {i}')
            for j in range(12):
                left = 56 + j*151
                draw.line((left, 1045, left+132, 1045), fill=red if j <= i else line, width=4)
            path = work / f'{lang}-{i:02}.png'; frame.save(path)
            entries += [f"file '{path}'", 'duration 9']
            transcript.append(f'{timestamp(i*9)[:-4]}  {title}\n{body}\n{foot}\n')
            vtt += [f'{timestamp(i*9)} --> {timestamp((i+1)*9)}', title, body.replace('\n\n','\n'), foot, '']
            if i == 0: frame.save(shots / ('video-poster.jpg' if lang == 'zh' else 'video-poster-en.jpg'), quality=91)
        entries.append(f"file '{path}'")
        concat = work / f'{lang}.txt'; concat.write_text('\n'.join(entries))
        video = media / f'md-duck-workflow-{lang}.mp4'
        subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',str(concat),'-t','108','-vf','fps=24,format=yuv420p','-c:v','libx264','-preset','medium','-crf','21','-movflags','+faststart',str(video)],check=True)
        intro = '108 秒字幕演示，无音频。基于真实 Mac 0.2.0 界面截图编排，使用独立演示文章库。Codex 要求仅填写，未提交任务；文件修改在演示库完成。发布为交接说明，未连接真实后台、未发布文章。Mac 与 Windows 使用相同的文件流程，界面和快捷键有所不同。\n\n' if lang == 'zh' else '108-second captioned walkthrough, without audio. Arranged from actual Mac 0.2.0 captures of an isolated demo library. The Codex request was entered, not submitted; file changes were saved in the demo library. The publishing step is illustrative. No live backend was connected or article published. Mac and Windows use the same file workflow, with different window appearance and shortcuts.\n\n'
        (media/f'md-duck-workflow-{lang}.txt').write_text(intro+'\n'.join(transcript))
        (media/f'md-duck-workflow-{lang}.vtt').write_text('\n'.join(vtt))
        manifest[lang] = {'seconds':108,'bytes':video.stat().st_size,'scenes':len(parts),'dimensions':[1920,1080],'audio':False,'version':'0.2.0','captureType':'genuine screenshots arranged as a walkthrough'}
print(json.dumps(manifest))
