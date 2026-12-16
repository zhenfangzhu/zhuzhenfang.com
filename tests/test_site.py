from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]


def read(relative_path: str) -> str:
    return (ROOT / relative_path).read_text(encoding="utf-8")


def relative_luminance(hex_color: str) -> float:
    channels = [int(hex_color[index:index + 2], 16) / 255 for index in (1, 3, 5)]
    linear = [value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4 for value in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def contrast_ratio(first: str, second: str) -> float:
    light, dark = sorted((relative_luminance(first), relative_luminance(second)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


def css_variable(css: str, name: str) -> str:
    match = re.search(rf"{re.escape(name)}:\s*(#[0-9a-fA-F]{{6}})", css)
    if not match:
        raise AssertionError(f"Missing CSS variable {name}")
    return match.group(1)


class SiteContractTests(unittest.TestCase):
    def test_custom_domain_is_canonical_everywhere(self):
        index = read("index.html")
        about = read("about/index.html")
        sitemap = read("sitemap.xml")
        self.assertTrue((ROOT / "CNAME").is_file(), "CNAME must exist for GitHub Pages")
        cname = read("CNAME")
        self.assertEqual(cname.strip(), "zhuzhenfang.com")
        self.assertIn('<link rel="canonical" href="https://zhuzhenfang.com/">', index)
        self.assertIn('<link rel="canonical" href="https://zhuzhenfang.com/about/">', about)
        self.assertIn('content="https://zhuzhenfang.com/"', index)
        self.assertIn("<loc>https://zhuzhenfang.com/</loc>", sitemap)
        self.assertNotIn("zhuzhenfangx.github.io", index + sitemap)

    def test_page_has_semantic_accessible_landmarks(self):
        index = read("index.html")
        for fragment in ('href="#main-content"', "<main", "</main>", '<footer'):
            self.assertIn(fragment, index)
        self.assertRegex(index, r'<img[^>]+alt="Portrait of Zhenfang Zhu"')
        self.assertEqual(index.count("<h1"), 1)
        self.assertNotIn('aria-label="Primary navigation"', index)
        self.assertIn("profile-intro", index)
        self.assertIn("contact-strip", index)
        self.assertIn('lang="zh-CN"', index)
        self.assertRegex(index, r'<img[^>]+width="[0-9]+"[^>]+height="[0-9]+"')

    def test_navigation_and_sections_match_new_information_architecture(self):
        index = read("index.html")
        for section_id in ("about", "education", "tools", "contact"):
            self.assertIn(f'id="{section_id}"', index)
        self.assertNotIn('id="interests"', index)
        for section_id in ("reality", "dreams"):
            self.assertIn(f'id="{section_id}"', index)
        self.assertIn('href="/founder-dna/"', index)
        self.assertIn('href="/board/"', index)
        for legacy_id in ("focus", "highlights", "publications", "awards"):
            self.assertNotIn(f'id="{legacy_id}"', index)

    def test_photo_cleaner_is_listed_in_each_tools_section_and_the_sitemap(self):
        for path in ("index.html", "zh/index.html", "en/index.html"):
            tools = read(path).split('id="tools"', 1)[1].split("</section>", 1)[0]
            self.assertEqual(tools.count('href="/photo-cleaner/"'), 1, path)
            if path != "en/index.html":
                self.assertIn("照片隐私清理", tools, path)
            if path != "zh/index.html":
                self.assertIn("Photo Metadata Remover", tools, path)
        self.assertIn("<loc>https://zhuzhenfang.com/photo-cleaner/</loc>", read("sitemap.xml"))

    def test_public_board_has_durable_shared_storage_contract(self):
        board = read("board/index.html")
        board_js = read("static/js/board.js")
        config = read("static/js/board-config.js")
        schema = read("supabase/board.sql")
        sitemap = read("sitemap.xml")

        self.assertIn('<link rel="canonical" href="https://zhuzhenfang.com/board/">', board)
        self.assertIn('id="board-editor"', board)
        self.assertIn('maxlength="20000"', board)
        self.assertIn("supabase.co", config)
        self.assertIn("sb_publishable_", config)
        self.assertNotIn("sb_secret_", config)
        self.assertIn('.from("public_boards")', board_js)
        self.assertIn('"postgres_changes"', board_js)
        self.assertIn("enable row level security", schema.lower())
        self.assertIn("Anyone can read the public board", schema)
        self.assertIn("Anyone can update the public board", schema)
        self.assertIn("<loc>https://zhuzhenfang.com/board/</loc>", sitemap)

    def test_private_boards_are_password_derived_and_not_publicly_listable(self):
        board = read("board/index.html")
        board_js = read("static/js/board.js")
        board_i18n = read("static/js/board-i18n.js")
        schema = read("supabase/private-boards.sql")

        for fragment in (
            'id="private-mode"',
            'id="private-room-form"',
            'id="private-room-password"',
            'pattern="[0-9]{6}"',
            'id="private-create-panel"',
            'id="create-room-form"',
            'id="private-workspace"',
            'id="private-board-editor"',
            'id="lock-private-room"',
        ):
            self.assertIn(fragment, board)

        self.assertEqual(board.count('minlength="6"'), 3)
        self.assertEqual(board.count('maxlength="6"'), 3)
        self.assertIn("const PIN_PATTERN = /^[0-9]{6}$/;", board_js)
        self.assertIn("请输入 6 位数字 PIN。", board_i18n)
        self.assertIn("Enter a six-digit PIN.", board_i18n)
        self.assertNotIn("4 位 PIN", board)
        self.assertNotIn("four-digit PIN", board_i18n)

        self.assertNotIn('id="private-room-code"', board)
        self.assertNotIn('id="new-room-code"', board)

        for crypto_contract in (
            '"PBKDF2"',
            '"SHA-256"',
            '"AES-GCM"',
            "1000000",
            "deriveRoomCredentials",
            "PIN_PATTERN",
            "PIN_ROOM_CONTEXT",
            "window.crypto.subtle.encrypt",
            "window.crypto.subtle.decrypt",
        ):
            self.assertIn(crypto_contract, board_js)

        self.assertIn("deriveRoomCredentials(pin)", board_js)
        self.assertIn("window.crypto.subtle.deriveBits", board_js)
        self.assertIn('["deriveBits"]', board_js)
        self.assertNotIn('["deriveKey"]', board_js)
        self.assertIn('window.history.replaceState(null, "", "/board/")', board_js)
        self.assertIn("这个 PIN 已被使用，请换一个。", board_i18n)
        self.assertIn('tr("status.pinUsed")', board_js)
        self.assertIn('.rpc("save_private_board_if_current"', board_js)
        self.assertIn('.rpc("read_private_board_versioned"', board_js)
        self.assertIn("p_expected_revision: privateRevision", board_js)
        self.assertIn("b.revision = p_expected_revision", schema)
        # PostgREST 14 retries 40001 instead of returning a business version conflict.
        self.assertIn("raise sqlstate 'PT409' using message = 'private_board_conflict'", schema)
        self.assertNotIn("errcode = '40001'", schema)
        self.assertIn("revoke all on function public.save_private_board(text, text, text, text, integer) from public, anon, authenticated", schema)
        self.assertNotIn("p_password", board_js)
        self.assertNotIn("localStorage", board_js)
        self.assertNotIn("sessionStorage", board_js)
        self.assertNotIn("location.hash", board_js)
        self.assertNotIn("location.search", board_js)
        self.assertNotIn("console.", board_js)

        self.assertIn("enable row level security", schema.lower())
        self.assertIn(
            "revoke all on table public.private_boards from public, anon, authenticated",
            schema.lower(),
        )
        self.assertNotIn("create policy", schema.lower())
        self.assertIn("security definer", schema.lower())
        self.assertIn("p_ttl_days not in (1, 7, 30)", schema)
        self.assertNotIn("password", schema.lower())

    def test_content_has_no_placeholders_or_empty_links(self):
        index = read("index.html")
        content = "\n".join(read(path) for path in (
            "contents/home.md",
            "contents/publications.md",
            "contents/awards.md",
        ))
        visible_text = re.sub(r"</?span(?:\s+[^>]*)?>", "", index + content)
        self.assertNotRegex(content, r"\[List your|href=[\"']#[\"']")
        for phrase in (
            "I am Zhenfang Zhu (朱振方), a co-founder of",
            "我是朱振方（Zhenfang Zhu），",
            "中国科学技术大学",
            "Software Systems",
            "软件系统",
            "Language Model Applications",
            "语言模型应用",
            "Developer Tools &amp; Open Source",
            "开发者工具与开源",
            "2019–2023",
            "Bachelor of Science",
            "理学学士",
        ):
            self.assertIn(phrase, visible_text)

    def test_about_page_has_searchable_identity_and_education(self):
        about = read("about/index.html")
        for phrase in (
            "朱振方",
            "Zhenfang Zhu",
            "中国科学技术大学",
            "University of Science and Technology of China",
            "2019",
            "2023",
            "理学学士",
            "Bachelor of Science",
        ):
            self.assertIn(phrase, about)
        self.assertIn('"@type": "Person"', about)
        self.assertIn('"hasCredential"', about)
        self.assertNotIn("Xavier", read("index.html") + about)
        self.assertIn("Redding AI", read("index.html"))
        self.assertIn("联合创始人", read("index.html"))
        self.assertIn('<p class="profile-role" data-lang="zh">Redding AI 联合创始人｜AI Agent 研究者</p>', about)
        self.assertIn('<p class="profile-role" data-lang="en">Redding AI Co-founder | AI Agent Researcher</p>', about)
        self.assertRegex(about, r'"jobTitle": \["Co-founder of Redding AI", "AI Agent researcher"\]')

    def test_homepage_search_titles_and_metadata_match_each_language(self):
        index = read("index.html")
        localized_homepages = index + read("en/index.html") + read("zh/index.html")

        for path in ("index.html", "en/index.html", "zh/index.html"):
            page = read(path)
            title = re.search(r'<title[^>]*>([^<]+)</title>', page).group(1)
            self.assertIn("Zhenfang Zhu", title)
            if path == "zh/index.html":
                self.assertIn("朱振方", title)
            self.assertIn(f'<meta property="og:title" content="{title}">', page)
            self.assertIn(f'<meta name="twitter:title" content="{title}">', page)
            language = "zh" if path == "zh/index.html" else "en"
            self.assertIn(f'data-title-{language}="{title}"', page)
        self.assertIn('<meta property="og:site_name" content="Zhenfang Zhu｜朱振方">', index)
        self.assertIn('"name": "Zhenfang Zhu｜朱振方"', index)
        self.assertIn('"alternateName": ["朱振方", "zhuzhenfang", "@zhuzhenfang", "zhenfangzhu"]', index)
        self.assertIn('"@type": "WebSite"', index)
        self.assertEqual(localized_homepages.count('<title id="title">'), 3)
        self.assertEqual(localized_homepages.count('<h1 class="site-title" id="profile-name"><span class="name-en">Zhenfang Zhu</span><span class="name-divider">｜</span><span class="name-zh">朱振方</span></h1>'), 3)
        self.assertNotIn('Zhu Zhenfang', localized_homepages + read("about/index.html"))
        self.assertIn('"familyName": "朱"', index)
        self.assertIn('"givenName": "振方"', index)
        self.assertIn('<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1">', index)
        self.assertNotIn("Personal Website", index)

    def test_homepage_exposes_name_and_language_specific_urls(self):
        index = read("index.html")
        sitemap = read("sitemap.xml")

        self.assertIn('<h1 class="site-title" id="profile-name"><span class="name-en">Zhenfang Zhu</span><span class="name-divider">｜</span><span class="name-zh">朱振方</span></h1>', index)
        self.assertNotIn("site-handle", index + read("en/index.html") + read("zh/index.html"))
        for language, path in (("en", "en"), ("zh-CN", "zh")):
            self.assertIn(
                f'<link rel="alternate" hreflang="{language}" href="https://zhuzhenfang.com/{path}/">',
                index,
            )
            self.assertIn(f"<loc>https://zhuzhenfang.com/{path}/</loc>", sitemap)

        for localized_path, canonical in (("en/index.html", "/en/"), ("zh/index.html", "/zh/")):
            localized = read(localized_path)
            self.assertIn(f'<link rel="canonical" href="https://zhuzhenfang.com{canonical}">', localized)
            self.assertIn('hreflang="x-default" href="https://zhuzhenfang.com/"', localized)

        # The language control may show either label; localized article copy stays single-language.
        for path, other in (("en/index.html", "zh"), ("zh/index.html", "en")):
            main = re.search(r"<main\b[^>]*>(.*?)</main>", read(path), re.DOTALL).group(1)
            self.assertNotIn(f'data-lang="{other}"', main)

    def test_homepage_uses_responsive_optimized_portrait(self):
        index = read("index.html")

        for image in ("photo-600.webp", "photo-1200.webp", "photo-1200.jpg"):
            self.assertTrue((ROOT / "static/assets/img" / image).is_file())
            self.assertIn(image, index)
        self.assertIn('width="1171" height="1200"', index)
        self.assertNotIn('src="static/assets/img/photo.jpg"', index)

    def test_copy_is_factual_and_not_marketing_style(self):
        home = read("contents/home.md")
        text = "\n".join((
            read("index.html"),
            home,
            read("contents/publications.md"),
            read("contents/awards.md"),
        )).lower()
        for phrase in (
            "ambitious ai systems",
            "high-impact technical ventures",
            "shape the future",
            "research × engineering × entrepreneurship",
            "venture building",
        ):
            self.assertNotIn(phrase, text)
        self.assertIn("Contact details are below.", home)
        self.assertIn("联系方式见下方。", home)

    def test_external_links_are_safe_and_email_is_preserved(self):
        home = read("contents/home.md")
        index = read("index.html")
        combined = index + "\n" + home
        contact_strip = re.search(r'<div class="[^"]*contact-strip[^"]*">(.*?)</div>', index, re.DOTALL)
        self.assertIsNotNone(contact_strip)
        self.assertEqual(combined.count('href="mailto:zhuzhenfang@ustc.edu"'), 1)
        self.assertEqual(combined.count('href="https://github.com/zhenfangzhu"'), 1)
        self.assertIn('href="mailto:zhuzhenfang@ustc.edu"', contact_strip.group(1))
        self.assertIn('href="https://github.com/zhenfangzhu"', contact_strip.group(1))
        self.assertIn("<span>zhuzhenfang@ustc.edu</span>", index)
        for tag in re.findall(r'<a\s+[^>]*target="_blank"[^>]*>', combined):
            self.assertIn('rel="noopener noreferrer"', tag)

    def test_dynamic_content_has_separate_language_variants(self):
        home = read("contents/home.md")
        interests = read("contents/publications.md")
        education = read("contents/awards.md")
        self.assertIn('<div data-lang="en">', home)
        self.assertIn('<div data-lang="zh" lang="zh-CN">', home)
        for label in ("软件系统", "语言模型应用", "开发者工具与开源"):
            self.assertIn(f'<strong>{label}</strong>', interests)
        self.assertIn('class="interest-list" data-lang="en"', interests)
        self.assertIn('class="interest-list" data-lang="zh"', interests)
        self.assertIn('class="education-list" data-lang="en"', education)
        self.assertIn('class="education-list" data-lang="zh"', education)

    def test_interest_supporting_copy_selector_only_targets_direct_spans(self):
        css = read("static/css/main.css")
        self.assertIn(".interest-row > span", css)
        self.assertNotRegex(css, r"\.interest-row\s+span\s*\{")

    def test_homepage_uses_reference_editorial_typography_without_webfonts(self):
        index = read("index.html")
        css = read("static/css/home.css")
        self.assertNotIn("fonts.googleapis.com", index)
        self.assertIn('"Iowan Old Style"', css)
        self.assertIn('"Palatino Linotype"', css)
        self.assertNotIn("Mulish", index)
        self.assertNotIn("Newsreader", index)

    def test_theme_color_matches_editorial_surface(self):
        for path in ("index.html", "zh/index.html", "en/index.html"):
            page = read(path)
            self.assertIn('<meta name="color-scheme" content="light dark">', page)
            self.assertIn('<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">', page)
            self.assertIn('<meta name="theme-color" content="#151514" media="(prefers-color-scheme: dark)">', page)

    def test_redundant_hidden_contact_copy_is_absent(self):
        awards = read("contents/awards.md")
        css = read("static/css/main.css")
        self.assertNotIn("contact-closing", awards)
        self.assertNotIn(".contact-closing", css)

    def test_text_and_focus_colors_meet_wcag_contrast(self):
        css = read("static/css/main.css")
        muted = css_variable(css, "--color-muted")
        paper = css_variable(css, "--color-paper")
        tint = css_variable(css, "--color-tint")
        focus = css_variable(css, "--color-focus")

        self.assertGreaterEqual(contrast_ratio(muted, paper), 4.5)
        self.assertGreaterEqual(contrast_ratio(muted, tint), 4.5)
        self.assertGreaterEqual(contrast_ratio(focus, paper), 3.0)
        self.assertIn("outline: 3px solid var(--color-focus)", css)
        self.assertRegex(css, r"\.site-footer\s+:focus-visible\s*\{[^}]*outline-color:\s*#fff")

    def test_css_contains_accessibility_and_responsive_contracts(self):
        css = read("static/css/main.css")
        for rule in (
            ".skip-link",
            ":focus-visible",
            "scroll-margin-top",
            "@media (max-width: 767.98px)",
            "@media (prefers-reduced-motion: reduce)",
            "max-width: 70ch",
        ):
            self.assertIn(rule, css)

    def test_homepage_matches_editorial_reference_contract(self):
        css = read("static/css/home.css")
        for rule in (
            "--ink: #282828",
            "--nav: #676767",
            "width: min(100%, 600px)",
            "grid-template-columns: minmax(500px, 600px) minmax(320px, 469px)",
            ".home-visual",
            "font-size: 19px",
            "object-fit: cover",
        ):
            self.assertIn(rule, css.lower())

    def test_homepage_places_language_control_in_the_top_corner(self):
        index = read("index.html")
        css = read("static/css/home.css")
        self.assertIn('class="bio-view-controls"', index)
        self.assertRegex(index, r'class="language-picker(?: [^"]+)?"')
        self.assertIn('class="language-menu"', index)
        self.assertIn('data-language-option="en"', index)
        self.assertIn('data-language-option="zh"', index)
        self.assertNotIn('class="language-bar"', index)
        self.assertNotIn('class="compact-index"', index)
        self.assertNotIn('href="#reality"', index)
        self.assertNotIn('href="#dreams"', index)
        self.assertNotIn("Primary navigation", index)
        self.assertNotIn(">Index<", index)
        self.assertNotIn(">索引<", index)
        self.assertNotIn('class="site-nav', index)
        self.assertNotIn("navbar", index)
        self.assertIn("min-height: 44px", css)
        self.assertIn(".language-picker--corner", css)
        self.assertLess(index.index('class="site-chrome"'), index.index('class="home-copy"'))

    def test_single_mathjax_runtime(self):
        index = read("index.html")
        self.assertLessEqual(index.count("MathJax-script"), 1)

    def test_founder_dna_is_deployable_and_keeps_data_local(self):
        app = read("founder-dna/index.html")
        sitemap = read("sitemap.xml")
        self.assertIn("Founder DNA 创始人禀赋测试", app)
        self.assertIn('<link rel="canonical" href="https://zhuzhenfang.com/founder-dna/">', app)
        self.assertIn("const STORAGE_KEY='founder-dna-v2'", app)
        self.assertIn("localStorage.getItem(STORAGE_KEY)", app)
        self.assertIn("localStorage.setItem(STORAGE_KEY", app)
        self.assertNotIn("fetch(", app)
        self.assertNotIn("XMLHttpRequest", app)
        self.assertNotIn("WebSocket", app)
        self.assertIn('class="site-return" href="/"', app)
        self.assertIn("<loc>https://zhuzhenfang.com/founder-dna/</loc>", sitemap)

    def test_founder_dna_is_a_public_assessment(self):
        app = read("founder-dna/index.html")
        translations = read("static/js/founder-i18n.js")
        self.assertIn("项目名称或类型", app)
        self.assertIn('id="welcome-founder-a"', app)
        self.assertIn('id="welcome-founder-b"', app)
        self.assertIn('id="welcome-founder-c"', app)
        self.assertIn("创建团队评估", app)
        self.assertIn("你的回答只保存在当前浏览器，不会上传到服务器。", app)
        self.assertIn("DEFAULT_NAMES=['创始人 A','创始人 B','创始人 C']", app)
        self.assertIn('"创建团队评估": "Create team assessment"', translations)
        self.assertNotIn("线下 AI 编程教育", app)
        self.assertNotIn("约 200 名付费用户", app)
        self.assertNotIn("当家长说", app)
        self.assertNotIn("孩子的课堂反应", app)
        self.assertNotIn("完成一次抖音增长实验", app)

    def test_founder_dna_supports_two_to_six_founders(self):
        app = read("founder-dna/index.html")
        translations = read("static/js/founder-i18n.js")
        self.assertIn("const FOUNDER_IDS=['A','B','C','D','E','F']", app)
        self.assertIn("const MIN_FOUNDERS=2,MAX_FOUNDERS=6", app)
        self.assertIn("data-welcome-add", app)
        self.assertIn('data-action="add-founder"', app)
        self.assertIn("data-remove-founder", app)
        self.assertIn("refreshTeamEvaluations(team)", app)
        self.assertIn("team.evaluations.length!==n*n", app)
        self.assertIn("total=data().evaluations.length", app)
        self.assertIn('"创始人 F": "Founder F"', translations)
        self.assertNotIn("founders.length===3", app)
        self.assertNotIn("evaluations.length===9", app)

    def test_dream_archive_is_public_and_linked_from_the_homepage(self):
        index = read("index.html")
        dreams = read("dreams/index.html")
        css = read("static/css/dream-forum.css")
        sitemap = read("sitemap.xml")
        self.assertIn('href="/dreams/"', index)
        self.assertIn("清醒是漫长的加载，为了那 1% 的睡眠。", index)
        self.assertIn("Wakefulness is a long loading screen for that 1% of sleep.", index)
        self.assertIn('<h2 class="dream-section-title" id="dreams-title">', index)
        self.assertIn('aria-labelledby="dreams-title"', index)
        self.assertNotIn("Waking life leaves credentials", index)
        self.assertNotIn("清醒时留下履历、作品、关系和时间", index)
        self.assertNotIn(">Archive<", index)
        self.assertNotIn(">档案<", index)
        self.assertIn("Loading… 99%", dreams)
        self.assertIn("清醒是漫长的加载，为了那 1% 的睡眠。", dreams)
        self.assertIn('id="topic-list"', dreams)
        self.assertIn("清醒梦", dreams)
        self.assertIn("层叠梦", dreams)
        self.assertIn("假醒梦", dreams)
        self.assertIn(".bbs-topic-list", css)
        self.assertIn(".bbs-topic-columns", css)
        self.assertIn("<loc>https://zhuzhenfang.com/dreams/</loc>", sitemap)

    def test_dream_pages_share_styles_and_use_inline_icons(self):
        archive = read("dreams/index.html")
        stylesheet = re.search(r'dream-forum\.css\?v=\d+', archive).group(0)
        for path in (ROOT / "dreams").rglob("index.html"):
            page = path.read_text(encoding="utf-8")
            self.assertIn(stylesheet, page, path)
            self.assertNotIn("bootstrap-icons", page, path)
            self.assertRegex(page, r'<svg\b[^>]*aria-hidden="true"')

    def test_dream_entries_use_smooth_progressive_navigation(self):
        dreams = read("dreams/index.html")
        css = read("static/css/dream-forum.css")
        navigation = read("static/js/dream-navigation.js")

        self.assertIn("dream-navigation.js", dreams)
        self.assertIn("@view-transition", css)
        self.assertIn("prefers-reduced-motion: reduce", css)
        self.assertIn("a[data-dream-link]", navigation)
        self.assertIn("event.metaKey", navigation)

    def test_first_lucid_dream_is_published_as_a_full_entry(self):
        dreams = read("dreams/index.html")
        entry = read("dreams/2024-10-19/index.html")
        sitemap = read("sitemap.xml")

        self.assertIn('href="/dreams/2024-10-19/"', dreams)
        self.assertIn('data-dream-link', dreams)
        self.assertIn("公开 4 条", dreams)
        self.assertIn('<span data-lang="zh">全部</span>', dreams)
        self.assertIn('<span data-lang="zh">未公开</span>', dreams)
        self.assertIn("2024年10月19日 午觉", entry)
        self.assertIn("清醒梦", entry)
        self.assertIn("困惑", entry)
        self.assertIn("妈妈你杀了爸爸", entry)
        self.assertIn("https://zhuzhenfang.com/dreams/2024-10-19/", sitemap)
        self.assertNotIn("bbs-post__author", entry)
        self.assertNotIn("1楼", entry)
        self.assertNotIn("只看楼主", entry)
        self.assertNotRegex(entry, r"<p>记录 00[1-4]</p>")
        self.assertNotIn("bbs-topbar", dreams + entry)
        self.assertNotIn("bbs-breadcrumb", dreams + entry)
        self.assertNotIn("<strong>朱振方</strong>", entry)
        self.assertNotIn(">朱振方的主页<", dreams + entry)
        self.assertRegex(dreams, r'<span data-lang="zh">全部</span>.*?<span>4</span>')
        self.assertRegex(dreams, r'<span data-lang="zh">未公开</span>.*?<b>322</b>')
        self.assertNotIn("bbs-board-stats", dreams)
        for dream_page in (
            dreams,
            entry,
            read("dreams/2025-01-08/index.html"),
            read("dreams/2025-05-04/index.html"),
            read("dreams/2025-06-12/index.html"),
        ):
            self.assertNotIn("bbs-footer", dream_page)

    def test_tools_share_one_persistent_language_setting(self):
        language = read("static/js/site-language.js")
        board = read("board/index.html")
        dreams = read("dreams/index.html")
        founder = read("founder-dna/index.html")

        self.assertIn('const STORAGE_KEY = "site-language"', language)
        self.assertIn("window.localStorage.setItem(STORAGE_KEY, next)", language)
        for page in (board, dreams, founder, read("photo-cleaner/index.html")):
            self.assertIn("site-language.js", page)
            self.assertIn("site-language.css", page)
        self.assertNotIn("bbs-notice", dreams)
        self.assertIn("Founder Profiles", read("static/js/founder-i18n.js"))

    def test_bilingual_pages_follow_the_browser_when_no_preference_exists(self):
        for path in ROOT.rglob("index.html"):
            page = path.read_text(encoding="utf-8")
            if 'site-language.js' in page:
                self.assertIn('data-language-default="browser"', page, path)
                self.assertIn('navigator.language', page.split("</head>")[0], path)

    def test_root_research_link_matches_the_localized_homepages(self):
        home = read("index.html")
        for language, suffix in (("en", "en/"), ("zh", "")):
            href = f'href="https://anthesis.ac.cn/{suffix}"'
            self.assertIn(href, read(f"{language}/index.html"))
            self.assertRegex(home, rf'data-lang="{language}">\s*<a class="index-row" {re.escape(href)}')

    def test_dream_filters_use_text_state_without_active_underline(self):
        dreams = read("dreams/index.html")
        css = read("static/css/dream-forum.css")

        self.assertIn('dream-forum.css?v=2026090501', dreams)
        self.assertIn('.bbs-categories a.is-active { border-bottom: 0; }', css)
        self.assertRegex(css, r"\.bbs-categories a\.is-active \{ color: var\(--bbs-text\); \}")
        self.assertRegex(css, r"\.bbs-categories \{[^}]*border-bottom: 0;")
        self.assertRegex(css, r"\.bbs-topic-list \{[^}]*border-top: 0;")
        self.assertNotIn("dream-entry-row::after", read("static/css/home.css"))

    def test_mutable_assets_use_cache_busting_versions(self):
        index = read("index.html")
        self.assertRegex(index, r'static/css/home\.css\?v=\d{8,}')
        self.assertRegex(index, r'static/js/language\.js\?v=\d{8,}')

    def test_homepage_uses_current_editorial_release_assets(self):
        index = read("index.html")
        css = read("static/css/home.css")
        for asset in ("static/css/home.css", "static/js/language.js"):
            versioned = re.search(re.escape(asset) + r"\?v=\d{8,}", index).group(0)
            for path in ("en/index.html", "zh/index.html"):
                self.assertIn(versioned, read(path))
        self.assertIn('--cjk-reading-font: "PingFang SC"', css)
        self.assertIn('html[data-language="zh"] .bio-view-panel [data-lang="zh"]', css)

    def test_homepage_follows_system_dark_mode(self):
        css = read("static/css/home.css")
        self.assertIn("color-scheme: light dark", css)
        self.assertIn("@media (prefers-color-scheme: dark)", css)
        self.assertIn("--page: #151514", css)
        self.assertIn("background: var(--page)", css)
        self.assertIn("--ink: #f1efe9", css)

    def test_all_public_pages_support_dark_mode(self):
        static_pages = (
            "index.html",
            "en/index.html",
            "zh/index.html",
            "about/index.html",
            "board/index.html",
            "dreams/index.html",
            "dreams/2024-10-19/index.html",
            "dreams/2025-01-08/index.html",
            "dreams/2025-05-04/index.html",
            "dreams/2025-06-12/index.html",
            "notes/index.html",
            "notes/2b-local-model/index.html",
            "notes/make-it-exist/index.html",
            "notes/things-i-believe/index.html",
            "founder-dna/index.html",
        )
        for path in static_pages:
            page = read(path)
            self.assertIn('<meta name="color-scheme" content="light dark">', page, path)
            self.assertIn('media="(prefers-color-scheme: light)"', page, path)
            self.assertIn('media="(prefers-color-scheme: dark)"', page, path)

        for path in (
            "static/css/home.css",
            "static/css/main.css",
            "static/css/board.css",
            "static/css/dream-forum.css",
        ):
            css = read(path)
            self.assertIn("color-scheme: light dark", css, path)
            self.assertIn("@media (prefers-color-scheme: dark)", css, path)

        founder = read("founder-dna/index.html")
        self.assertIn("matchMedia('(prefers-color-scheme: dark)').matches", founder)
        self.assertIn("settings:{theme:'system'}", founder)

    def test_homepage_dream_archive_is_clearly_labeled_as_navigation(self):
        for path, label, action in (
            ("index.html", "另一边", "进入 →"),
            ("en/index.html", "The Other Side", "Enter →"),
            ("zh/index.html", "另一边", "进入 →"),
        ):
            page = read(path)
            self.assertIn('class="dream-section-title"', page)
            self.assertIn(label, page)
            self.assertIn(action, page)
            self.assertIn('aria-labelledby="dreams-title"', page)

    def test_make_it_exist_editions_are_static_and_linked_from_their_homepages(self):
        zh = "/notes/make-it-exist/"
        en = "/en/notes/make-it-exist/"
        self.assertIn('class="index-row" href="https://anthesis.ac.cn/en/"', read("en/index.html"))
        for route, language, home, opening in (
            (zh, "zh-CN", "zh/index.html", "把原本不存在的东西，带到这个世界里。"),
            (en, "en", "en/index.html", "Bringing something that did not exist into this world."),
        ):
            with self.subTest(route=route):
                page = read(route.strip("/") + "/index.html")
                self.assertIn(f'<html lang="{language}"', page)
                self.assertIn(opening, page)
                self.assertIn("Creator.", page)
                self.assertNotIn('<strong>Creator.</strong>', page)
                self.assertEqual(page.count('class="essay-pair"'), 2)
                self.assertNotIn('class="essay-byline"', page)
                self.assertIn('/static/css/notes.css', page)
                self.assertIn(f'href="{route}"', read(home))
                self.assertIn(f'href="{route}"', read("index.html"))
                self.assertIn(f'<link rel="canonical" href="https://zhuzhenfang.com{route}">', page)
                self.assertIn(f'<loc>https://zhuzhenfang.com{route}</loc>', read("sitemap.xml"))
                for tag, target in (("zh-CN", zh), ("en", en)):
                    self.assertIn(f'hreflang="{tag}" href="https://zhuzhenfang.com{target}"', page)
                    self.assertIn(f'<a href="{target}" role="menuitemradio"', page)

    def test_shipping_manifesto_is_an_independent_article(self):
        note = read("notes/shipping-is-thinking/index.html")

        for phrase in (
            "Shipping fast beats the best strategy.",
            "后来我发现恰恰相反。",
            "很多问题只有把东西交到真实的人手里才会出现。",
            "Ship 不是执行的最后一步。Ship 本身就是思考的一部分",
            "Shipping is not the final step of execution.",
        ):
            self.assertIn(phrase, note)

        for removed_copy in (
            "赚钱第一性原理",
            "逻辑链条",
            "Total Wealth",
            "Value Growth Formula",
            "MathJax-script",
        ):
            self.assertNotIn(removed_copy, note)

        self.assertNotIn('class="belief-byline"', note)
        self.assertIn('/static/css/notes.css', note)
        self.assertNotIn('class="belief-card"', note)
        self.assertNotIn('class="belief-kicker"', note)
        self.assertIn('href="/notes/things-i-believe/"', note)

    def test_belief_collection_links_to_independent_articles(self):
        collection = read("notes/things-i-believe/index.html")
        organization = read("notes/organization-beyond-products/index.html")
        for slug in ("shipping-is-thinking", "organization-beyond-products", "2b-local-model"):
            self.assertIn(f'href="/notes/{slug}/"', collection)
            self.assertIn(f"<loc>https://zhuzhenfang.com/notes/{slug}/</loc>", read("sitemap.xml"))
        self.assertIn('"@type": "CollectionPage"', collection)
        self.assertNotIn("我曾经以为，想清楚以后再开始", collection)
        self.assertNotIn("Shipping fast beats the best strategy.", organization)
        self.assertIn("组织复利。如果创业十年", organization)
        self.assertIn('href="/notes/things-i-believe/"', organization)

    def test_belief_column_name_and_homepage_copy_are_consistent(self):
        for path in ("index.html", "zh/index.html"):
            home = read(path)
            self.assertIn("它拥有记忆，理解人的价值观，并随着人的能力成长而成长。", home)
            self.assertIn("修改那些根本没人要求他们做的小游戏和工具", home)
            self.assertIn("我相信的事", home)
        for path in ("index.html", "en/index.html"):
            self.assertIn("Things I Believe", read(path))
            self.assertIn("About this site", read(path))
        for path in (ROOT / "notes").rglob("index.html"):
            page = path.read_text(encoding="utf-8")
            self.assertNotIn("我所相信的事", page, path)
            self.assertNotIn("Things I believe", page, path)

    def test_local_model_article_has_sharing_metadata_and_dark_colors(self):
        page = read("notes/2b-local-model/index.html")
        for tag in ('name="description"', 'property="og:image"', 'name="twitter:image"'):
            self.assertRegex(page, rf'<meta {tag} content="[^"]+">')
        self.assertIn('"@type": "BlogPosting"', page)
        css = read("notes/2b-local-model/essay.css")
        self.assertNotIn("color-scheme: light;", css)
        self.assertIn("@media (prefers-color-scheme: dark)", css)

    def test_visit_stats_skip_the_notes_redirect_and_the_local_photo_cleaner(self):
        excluded = {"notes/index.html", "photo-cleaner/index.html"}
        for path in ROOT.rglob("index.html"):
            page = path.read_text(encoding="utf-8")
            relative = path.relative_to(ROOT).as_posix()
            self.assertEqual(page.count('/static/js/visit-stats.js'), 0 if relative in excluded else 1, path)
            is_home = relative in ("index.html", "en/index.html", "zh/index.html")
            self.assertEqual('id="busuanzi_container_site_pv"' in page, is_home, path)

    def test_homepage_has_busuanzi_site_stats(self):
        index = read("index.html")
        css = read("static/css/home.css")
        self.assertIn(
            'src="./static/js/visit-stats.js?v=2026121201"',
            index,
        )
        self.assertIn('id="busuanzi_container_site_pv"', index)
        self.assertIn('id="busuanzi_value_site_pv"', index)
        self.assertIn('id="busuanzi_container_site_uv"', index)
        self.assertIn('id="busuanzi_value_site_uv"', index)
        self.assertIn(".footer-stats", css)

    def test_dream_pages_keep_counting_without_visible_stats(self):
        dreams_css = read("static/css/dream-forum.css")
        self.assertIn(".dream-footer", dreams_css)
        self.assertIn(".footer-stats", dreams_css)
        for path in (
            "dreams/index.html",
            "dreams/2024-10-19/index.html",
            "dreams/2025-01-08/index.html",
            "dreams/2025-05-04/index.html",
            "dreams/2025-06-12/index.html",
        ):
            page = read(path)
            self.assertIn(
                'src="/static/js/visit-stats.js?v=2026121201"',
                page,
            )
            self.assertNotIn('id="busuanzi_container_site_pv"', page)
            self.assertNotIn('id="busuanzi_value_site_pv"', page)
            self.assertNotIn('id="busuanzi_container_site_uv"', page)
            self.assertNotIn('id="busuanzi_value_site_uv"', page)
            self.assertIn('class="dream-footer"', page)

    def test_contact_section_uses_editorial_index_rows(self):
        index = read("index.html")
        css = read("static/css/home.css")
        self.assertIn("profile-contact", index)
        self.assertIn('href="mailto:zhuzhenfang@ustc.edu"', index)
        self.assertIn('href="https://github.com/zhenfangzhu"', index)
        self.assertIn("grid-template-columns: minmax(0, 1fr) auto", css)
        self.assertNotIn("For relevant technical or product conversations", index)
        self.assertNotIn("欢迎就相关技术或产品问题与我交流", index)

    def test_language_switcher_changes_and_remembers_the_ui_language(self):
        index = read("index.html")
        about = read("about/index.html")
        css = read("static/css/home.css")
        language_js = read("static/js/language.js")
        self.assertIn('class="language-toggle"', index)
        self.assertIn('class="language-toggle"', about)
        self.assertIn('aria-haspopup="menu"', index)
        self.assertNotIn('class="language-select"', about)
        self.assertIn('data-lang="en"', index)
        self.assertIn('data-lang="zh"', index)
        self.assertIn('html[data-language="en"] [data-lang="zh"]', css)
        self.assertIn('html[data-language="zh"] [data-lang="en"]', css)
        self.assertIn('window.localStorage.setItem(STORAGE_KEY, nextLanguage)', language_js)
        self.assertIn('document.documentElement.lang = nextLanguage === "zh" ? "zh-CN" : "en"', language_js)
        self.assertIn('option.dataset.languageOption', language_js)
        self.assertIn('setLanguageMenuOpen', language_js)

    def test_homepage_uses_the_reduced_content_order_without_a_mode_switch(self):
        index = read("index.html")
        css = read("static/css/home.css")
        language_js = read("static/js/language.js")

        self.assertNotIn("data-reading-mode", index)
        self.assertNotIn("data-set-mode", index)
        self.assertNotIn("data-mode", index)
        self.assertNotIn("reading-mode-switch", css)
        self.assertNotIn("site-reading-mode", language_js)
        self.assertIn('id="reality"', index)
        self.assertIn('id="dreams"', index)
        for label in ("实用工具", "教育经历", "联系方式"):
            self.assertIn(label, index)
        homepage_body = index.split("<body", 1)[1]
        for removed_copy in ("现实</span>", "关注方向", "Software Systems", "软件系统"):
            self.assertNotIn(removed_copy, homepage_body)
        self.assertLess(index.index('id="dreams"'), index.index('id="education"'))
        self.assertLess(index.index('id="education"'), index.index('id="tools"'))
        self.assertLess(index.index('id="tools"'), index.index('id="contact"'))

    def test_homepage_uses_the_new_bilingual_default_bio_and_preserves_the_dream_long_view(self):
        index = read("index.html")
        default_panel = re.search(r'id="bio-default".*?id="bio-long"', index, re.DOTALL)
        long_panel = re.search(r'id="bio-long".*?</section>', index, re.DOTALL)
        self.assertIsNotNone(default_panel)
        self.assertIsNotNone(long_panel)
        for phrase in (
            "我是朱振方（Zhenfang Zhu），",
            "阅定未来（Redding AI）</a>联合创始人，本科毕业于中国科学技术大学。",
            "I am Zhenfang Zhu (朱振方), a co-founder of",
            "I earned my bachelor's degree from the University of Science and Technology of China.",
            "我想创造一种与人共同成长的智能。",
            "它拥有记忆，理解人的价值观，并随着人的能力成长而成长。",
            "多年以后，我更关心的不是 AI 变得有多强大，而是与它共同生活的我们，成为了怎样的人。",
            "I want to build intelligence that grows with us.",
            "Intelligence that remembers, understands what we value, and evolves as we do.",
            "Years from now, I’ll care less about how powerful AI has become and more about who we’ve become after living alongside it.",
        ):
            self.assertIn(phrase, default_panel.group(0))
            self.assertNotIn(phrase, long_panel.group(0))
        for phrase in (
            "我越来越不相信，现实只发生在清醒的时候。",
            "真正重要的是，一段经历有没有改变之后的你。",
            "如果一个梦让我十年后仍然恐惧、怀念或者做出不同的选择",
            "所以我开始记录两边。",
            "这里不是我的个人主页。",
            "我只是此刻，站在这一边记录。",
            "下一次醒来，我也许就在另一边。",
        ):
            self.assertIn(phrase, long_panel.group(0))
            self.assertNotIn(phrase, default_panel.group(0))

        self.assertIn('role="tablist"', index)
        self.assertIn('data-bio-view="default"', index)
        self.assertIn('data-bio-view="long"', index)
        self.assertIn('id="bio-long" role="tabpanel"', index)
        self.assertIn('<span data-lang="en">About this site</span>', index)
        self.assertIn("<strong>智能的终极价值，不是让机器成为更强大的机器，而是让人成为更有可能的人。</strong>", default_panel.group(0))
        self.assertIn("<strong>The ultimate value of intelligence is not to make machines more powerful, but to expand the possibilities of who we can become.</strong>", default_panel.group(0))
        self.assertIn("What truly matters is whether an experience changes who you become afterward.", long_panel.group(0))
        self.assertIn("So I began recording both sides.", long_panel.group(0))
        self.assertIn("activateBioView", read("static/js/language.js"))

    def test_portrait_is_a_compact_right_column(self):
        css = read("static/css/home.css")
        index = read("index.html")
        self.assertIn('class="home-visual"', index)
        self.assertIn('class="home-visual-image"', index)
        self.assertNotIn('class="profile-avatar"', index)
        self.assertRegex(css, r"\.home-copy\s*\{[^}]*grid-column:\s*1")
        self.assertRegex(css, r"\.home-visual\s*\{[^}]*grid-column:\s*2")
        self.assertIn("minmax(320px, 469px)", css)
        self.assertIn("height: min(760px", css)
        # The portrait starts alongside the name, without the former top offset.
        self.assertRegex(css, r"\.home-visual\s*\{[^}]*grid-row:\s*1\s*;[^}]*margin-top:\s*0\s*;")
        self.assertIn("object-fit: cover", css)
        self.assertIn("object-position: 70% center", css)
        self.assertIn("border-radius: 8px", css)

    def test_portrait_has_a_mobile_editorial_crop(self):
        for path in ("index.html", "en/index.html", "zh/index.html"):
            page = read(path)
            self.assertIn('class="mobile-profile-visual"', page)
            prefix = "." if path == "index.html" else ".."
            srcset = f'{prefix}/static/assets/img/photo-600.webp 600w, {prefix}/static/assets/img/photo-1200.webp 1200w'
            # The hidden layout can still download a portrait. Both must select the same file.
            sizes = re.findall(rf'<source\b[^>]*srcset="{re.escape(srcset)}"[^>]*sizes="([^"]+)"', page)
            self.assertEqual(len(sizes), 2, path)
            self.assertEqual(sizes[0], sizes[1], path)

        css = read("static/css/home.css")
        self.assertRegex(css, r"\.mobile-profile-visual\s*\{[^}]*aspect-ratio:\s*4 / 3")
        self.assertRegex(css, r"@media \(min-width: 1100px\)[\s\S]*?\.mobile-profile-visual\s*\{[^}]*display:\s*none")


if __name__ == "__main__":
    unittest.main()
