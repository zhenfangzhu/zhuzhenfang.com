"""Factual person identity and explicit attribution in public discovery pages."""

import importlib.util
import json
from pathlib import Path
import re
import unittest

from test_echoes import ORIGIN, Page, is_type, normalized


ROOT = Path(__file__).resolve().parents[1]
PROFILE_PAGES = ('index.html', 'en/index.html', 'zh/index.html', 'about/index.html')
PERSON_ID = ORIGIN + '/#person'
SITE_ID = ORIGIN + '/#website'
COMPANY_URL = 'https://redding-ai.com/'
COMPANY_ABOUT = 'https://www.redding-ai.com/about.html'


class DiscoveryIdentityTests(unittest.TestCase):
    def test_profiles_reference_one_site_and_have_distinct_consistent_descriptions(self):
        descriptions = set()
        for relative in PROFILE_PAGES:
            with self.subTest(page=relative):
                page = Page(ROOT / relative)
                nodes = page.structured_nodes()
                profile, = [node for node in nodes if is_type(node, 'ProfilePage')]
                self.assertEqual(profile['isPartOf']['@id'], SITE_ID)
                sites = [node for node in nodes if is_type(node, 'WebSite')]
                self.assertEqual([site['@id'] for site in sites], [SITE_ID] if relative == 'index.html' else [])
                if sites:
                    self.assertEqual(sites[0]['url'], ORIGIN + '/')
                    self.assertEqual(sites[0]['publisher']['@id'], PERSON_ID)
                description = profile['description']
                self.assertNotIn(description, descriptions)
                descriptions.add(description)
                for attr, key in [('name', 'description'), ('property', 'og:description'),
                                  ('name', 'twitter:description')]:
                    tag, = page.elements('meta', **{attr: key})
                    self.assertEqual(tag.attrs['content'], description)

    def test_profiles_reuse_one_person_and_cite_the_actual_company_profile(self):
        for relative in PROFILE_PAGES:
            with self.subTest(page=relative):
                page = Page(ROOT / relative)
                profile, = [node for node in page.structured_nodes() if is_type(node, 'ProfilePage')]
                person = profile['mainEntity']
                self.assertEqual(person['@id'], PERSON_ID)
                self.assertEqual(person['name'], 'Zhenfang Zhu')
                self.assertIn('朱振方', person['alternateName'])
                self.assertNotIn('朱志邦', person['alternateName'])
                visible = page.elements('body')[0].text().casefold()
                for value in [person['name'], *person['alternateName'], *person.get('knowsAbout', [])]:
                    self.assertIn(value.casefold(), visible)
                organization = person['affiliation']
                self.assertEqual(organization['@id'], COMPANY_URL + '#organization')
                self.assertEqual(organization['url'], COMPANY_URL)
                self.assertEqual(organization['founder']['@id'], PERSON_ID)
                company_profile, = [node for node in person['subjectOf']
                                    if node.get('url') == COMPANY_ABOUT]
                self.assertEqual(company_profile['@id'], COMPANY_ABOUT)
                self.assertEqual(profile['citation']['@id'], COMPANY_ABOUT)
                self.assertIn('https://github.com/zhenfangzhu', person['sameAs'])

    def test_essay_sources_and_dates_match_the_visible_article(self):
        for directory in ('notes', 'en/notes'):
            for path in (ROOT / directory).glob('*/index.html'):
                with self.subTest(page=path):
                    page = Page(path)
                    if not page.elements('meta', property='og:type', content='article'):
                        continue
                    post, = [node for node in page.structured_nodes() if is_type(node, 'BlogPosting')]
                    canonical, = page.elements('link', rel='canonical')
                    self.assertEqual(post['url'], canonical.attrs['href'])
                    self.assertEqual(post['author']['@id'], PERSON_ID)
                    if 'sameAs' in post:
                        self.assertIn(post['sameAs'], [a.attrs.get('href') for a in page.elements('a') if a.text().strip()])
                    dates = [t.attrs.get('datetime', '')[:10] for t in page.elements('time') if t.text().strip()]
                    for field in ('dateCreated', 'datePublished'):
                        if field in post:
                            self.assertIn(post[field][:10], dates)

    def test_make_it_exist_breadcrumb_follows_the_localized_home_link(self):
        for relative in ('notes/make-it-exist/index.html', 'en/notes/make-it-exist/index.html'):
            with self.subTest(page=relative):
                page = Page(ROOT / relative)
                home, = [link for link in page.elements('a') if link.has_class('site-return')]
                canonical, = page.elements('link', rel='canonical')
                trail, = [node for node in page.structured_nodes() if is_type(node, 'BreadcrumbList')]
                self.assertEqual([(item['position'], item['item']) for item in trail['itemListElement']],
                                 [(1, ORIGIN + home.attrs['href']), (2, canonical.attrs['href'])])

    def test_about_biography_and_evidence_are_readable_without_metadata_or_javascript(self):
        page = Page(ROOT / 'about/index.html')
        paragraphs = [element for element in page.elements('p')
                      if element.has_class('profile-bio')]
        chinese, chinese_question, chinese_research = [
            element for element in paragraphs if element.attrs.get('data-lang') == 'zh']
        english, english_question, english_research = [
            element for element in paragraphs if element.attrs.get('data-lang') == 'en']
        for fact in ['朱振方', 'Zhenfang Zhu', 'Redding AI', '联合创始人', '中国科学技术大学', '理学学士']:
            self.assertIn(fact, chinese.text())
        self.assertTrue(chinese.text().startswith('我是朱振方'))
        self.assertTrue(english.text().startswith('I am Zhenfang Zhu'))
        for fact in ['Zhenfang Zhu', 'co-founder', 'Bachelor of Science',
                     'University of Science and Technology of China']:
            self.assertIn(fact, english.text())
        self.assertIn('把判断留给人', chinese_question.text())
        self.assertIn('leave the decision to them', english_question.text())
        for paragraph in (chinese_research, english_research):
            link, = [element for element in paragraph.walk() if element.tag == 'a']
            self.assertEqual(link.attrs['href'], 'https://anthesis.ac.cn/en/' if paragraph is english_research else 'https://anthesis.ac.cn/')
        works, = page.elements('section', **{'aria-labelledby': 'works-title'})
        work_links = [element.attrs.get('href') for element in works.walk() if element.tag == 'a']
        self.assertCountEqual(work_links, ['/photo-cleaner/', '/founder-dna/', '/shicao/', '/board/'])
        self.assertFalse(page.elements('section', **{'aria-labelledby': 'public-sources-title'}))
        links = [element.attrs.get('href') for element in page.elements('a')]
        self.assertIn(COMPANY_ABOUT, links)
        self.assertIn('https://github.com/zhenfangzhu', links)

    def test_tools_credit_the_same_person_as_the_profiles(self):
        for relative in ['photo-cleaner/index.html', 'founder-dna/index.html', 'shicao/index.html', 'board/index.html']:
            with self.subTest(page=relative):
                applications = [node for node in Page(ROOT / relative).structured_nodes()
                                if is_type(node, 'WebApplication')]
                self.assertEqual(len(applications), 1)
                self.assertEqual(applications[0]['author']['@id'], PERSON_ID)


class EchoesAttributionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('build_echoes_identity', ROOT / 'scripts/build_echoes.py')
        cls.builder = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.builder)
        cls.entries = [json.loads(path.read_text()) for path in (ROOT / 'echoes/content').glob('*.json')]
        cls.template = (ROOT / 'echoes/_template.html').read_text()

    def test_published_notes_distinguish_the_compiler_from_the_original_content(self):
        for entry in self.entries:
            if entry['status'] != 'published':
                continue
            with self.subTest(note=entry['id']):
                page = Page(ROOT / 'echoes' / entry['id'] / 'index.html')
                article, = [node for node in page.structured_nodes() if is_type(node, 'Article')]
                self.assertEqual(article['author']['@id'], PERSON_ID)
                self.assertEqual(article['isPartOf']['@id'], 'https://zhuzhenfang.com/#website')
                author_links = page.elements('a', rel='author')
                self.assertTrue(any(link.attrs.get('href') == '/about/' and '朱振方' in link.text()
                                    for link in author_links))
                self.assertIn('听后笔记', page.root.text())
                self.assertNotIn('datePublished', article, 'A note date is not a verified publication date')
                source_url = re.search(r'https?://[^\s]+', entry['source'])
                source_title = entry['source'][:source_url.start()].strip() if source_url else entry['source'].strip()
                citation = article['citation']
                self.assertNotIn('author', citation, 'Do not infer original creators from titles')
                self.assertNotIn('datePublished', citation, 'Do not infer original publication dates')
                self.assertEqual(citation['name'], source_title or entry.get('source_short') or source_url.group())
                sources, = [element for element in page.elements('aside') if element.has_class('echo-source-detail')]
                self.assertIn(normalized(citation['name']), normalized(sources.text()))
                if source_url:
                    self.assertEqual(citation['url'], source_url.group())
                    self.assertEqual(article['isBasedOn']['@id'], source_url.group())
                    self.assertTrue(any(link.attrs.get('href') == source_url.group()
                                        for link in sources.walk() if link.tag == 'a'))

    def test_directory_has_a_visible_author_link_and_the_same_entity_id(self):
        page = Page(ROOT / 'echoes/index.html')
        collection, = [node for node in page.structured_nodes() if is_type(node, 'CollectionPage')]
        self.assertEqual(collection['author']['@id'], PERSON_ID)
        self.assertTrue(any(link.attrs.get('href') == '/about/' and '朱振方' in link.text()
                            for link in page.elements('a', rel='author')))

    def entry(self, source):
        return {'id': 'source-attribution', 'date': '2026-01-05', 'status': 'published',
                'title': 'Listening note', 'summary': 'A listening note, not the original recording.',
                'type': '视频', 'source': source,
                'sections': [{'items': [{'text': 'An excerpt or takeaway.', 'note': 'My comment.'}]}]}

    def test_source_titles_with_markup_are_rendered_as_text_in_both_contexts(self):
        title = 'Source </script><img src=x onerror=alert(1)> & "quoted title"'
        source_url = 'https://example.com/recording?q=1&part=2'
        page = Page(source=self.builder.share_page(self.entry(title + ' ' + source_url), self.template))
        self.assertFalse(page.elements('img'))
        self.assertFalse(any('onerror' in element.attrs for element in page.root.walk()))
        sources, = [element for element in page.elements('aside') if element.has_class('echo-source-detail')]
        self.assertIn(title, sources.text())
        article, = [node for node in page.structured_nodes() if is_type(node, 'Article')]
        self.assertEqual(article['citation']['name'], title)
        self.assertEqual(article['citation']['url'], source_url)

    def test_named_sources_without_urls_are_preserved_without_inventing_an_external_identity(self):
        title = 'Offline source "title" & <context>'
        page = Page(source=self.builder.share_page(self.entry(title), self.template))
        self.assertIn(title, page.root.text())
        article, = [node for node in page.structured_nodes() if is_type(node, 'Article')]
        self.assertEqual(article['citation']['name'], title)
        self.assertNotIn('url', article['citation'])
        self.assertNotIn('@id', article['citation'])
        self.assertNotIn('author', article['citation'])


if __name__ == '__main__':
    unittest.main()
