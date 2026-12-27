# Daily English

A browser-only English learning app. It does not use generative AI, an application backend, or a private API key.

## Sentence source: Tatoeba

Daily sentence candidates now come from the public, read-only [Tatoeba API v1](https://api.tatoeba.org/). The API is publicly accessible without authentication, and `/v1` endpoints are documented as stable.

The app requests English sentences that have a directly linked Indonesian translation. It also asks Tatoeba to exclude unapproved and orphaned (unowned) English sentences and translations, and to exclude entries with known licensing problems. The request uses a random sort and asks for a pool of up to 300 candidates between 8 and 35 words.

The browser then applies local filters:

- Keep only sentences with an owned, approved source and owned, approved direct Indonesian translation, whose lightweight local part-of-speech detector identifies **at least 4 and up to 7** of these categories: noun, adjective, verb, adverb, preposition, pronoun, and conjunction.
- Assign Beginner, Intermediate, or Advanced using sentence length and structural-complexity heuristics. These are application learning labels, not official CEFR ratings.
- Exclude sentence IDs already used in the current rotation cycle.
- Compare candidate wording with the local Sentence Collection and the other two candidates to reduce repetitions and near-duplicates.

The app picks one sentence per level, saves the daily set and candidate pool in IndexedDB, and reuses the saved set when the page is reopened that day. The candidate pool is cached for up to eight hours. When the pool does not contain a suitable candidate for every level, the app requests one fresh sample before falling back to the local sentence bank in `data/sentences.json`.

**Important limitations:** Tatoeba is a community-contributed sentence collection, not a professionally edited teaching corpus. Tatoeba states that it cannot guarantee the accuracy of translations or systematically review all sentence content. The app's part-of-speech detector and difficulty classifier are heuristic, not a full linguistic parser. The 4–7 category check is a local screening heuristic, not a formal linguistic guarantee; false positives and false negatives remain possible. Review a sentence manually when exact grammatical analysis is important.

### Tatoeba attribution

Tatoeba content is reused under the license attached to each sentence. The app displays a link to the source sentence, the sentence contributor, its license, and the Indonesian translation contributor and license (when provided). Tatoeba's terms require attribution to the author when reusing CC-BY text. Do not remove these attribution details when sharing or redistributing sentence data.

References:

- [Tatoeba API documentation](https://api.tatoeba.org/)
- [Tatoeba terms of use and sentence licenses](https://tatoeba.org/en/terms_of_use)
- [Tatoeba API migration guide](https://en.wiki.tatoeba.org/articles/show/api-migration-v1)

## Other data providers

1. **Free Dictionary API** — definitions, parts of speech, phonetics, audio, and available synonyms. Endpoint: `https://api.dictionaryapi.dev/api/v2/entries/en/{word}`.
2. **Datamuse** — related words and synonyms. Endpoint: `https://api.datamuse.com/words?rel_syn={word}&md=dp&max=12`.
3. **MyMemory** — English-to-Indonesian word translation. Endpoint: `https://api.mymemory.translated.net/get?q={word}&langpair=en|id`.

These services are queried only when a learner opens a word that has not already been enriched and cached locally. Synonym lookup is part-of-speech aware: Datamuse results are retained only when their POS tag matches the selected dictionary sense. Function words (including pronouns, prepositions, conjunctions, articles, and forms of the verb `be`) are not assigned arbitrary thesaurus results. For example, `are` is treated as a present-tense form of `be`, explained in Indonesian, and shown without misleading noun synonyms such as `dekameter`. A small reviewed local lexicon also provides reliable Indonesian meanings and POS-specific synonyms for frequent words when a translation provider is unavailable. For example, `want` is identified as a verb and receives the Indonesian gloss `ingin / menginginkan / menghendaki`, with carefully selected verb synonyms such as `wish` and `desire`. The word card explains when a direct synonym is not natural or useful. Vocabulary enrichment records use version 5; older cached cards are refreshed the next time they are opened, replacing missing meanings or mismatched synonyms without deleting their review history or saved contexts. API failures do not block lessons, sentence history, vocabulary collection, or quizzes. Vocabulary cards opened from the collection are refreshed through the same enrichment path.

## Configuration

`config.json` controls the providers, Tatoeba search criteria, request timeouts, and daily selection behavior. No API key is required by the default configuration. You can disable a provider by changing its `enabled` value to `false`.

Example:

```json
{
  "version": 3,
  "timezone": "Asia/Jakarta",
  "providers": {
    "sentences": {
      "enabled": true,
      "name": "Tatoeba API",
      "baseUrl": "https://api.tatoeba.org/v1/sentences",
      "language": "eng",
      "translationLanguage": "ind",
      "minWords": 8,
      "maxWords": 35,
      "limit": 300,
      "timeoutMs": 16000,
      "requireDirectTranslation": true,
      "requireApproved": true
    },
    "dictionary": {
      "enabled": true,
      "baseUrl": "https://api.dictionaryapi.dev/api/v2/entries/en/",
      "timeoutMs": 8000
    },
    "synonyms": {
      "enabled": true,
      "baseUrl": "https://api.datamuse.com/words",
      "timeoutMs": 7000
    },
    "translation": {
      "enabled": true,
      "baseUrl": "https://api.mymemory.translated.net/get",
      "source": "en",
      "target": "id",
      "timeoutMs": 8000
    }
  },
  "daily": {
    "sentencesPerDay": 3,
    "avoidSimilarSentences": true,
    "minPartsOfSpeech": 4,
    "maxPartsOfSpeech": 7
  }
}
```

`minPartsOfSpeech` and `maxPartsOfSpeech` control the accepted category range. The default is 4–7 detected categories, inclusive. You can raise the minimum for stricter sentence selection or lower it to improve candidate availability. The detector is heuristic and can make mistakes.

## Run locally

The app fetches `config.json` and `data/sentences.json`, so do not open `index.html` directly with a `file://` URL. Run a local static server from this folder:

```bash
python -m http.server 8000
```

Open <http://localhost:8000>.

You can publish the complete folder to a static host. No server-side runtime is needed. Tatoeba and the word-data providers must allow the browser request and be reachable from the visitor's network.

## Sentence loading and request protection

- Initial loading and every sentence-set change display a centered loading panel over the lesson cards. The panel explains that Tatoeba candidates are being fetched, filtered, and saved.
- While a sentence request is active, the **Pick another set**, **Reset used sentence pool**, and **Test providers** controls are disabled. The main button changes to a loading state with a spinner.
- Sentence selection is protected by a shared in-flight promise. Repeated clicks or duplicate event calls reuse the current request instead of launching additional Tatoeba requests.
- The loading state is always cleared in a `finally` block, including when the API times out or returns an error. Existing lesson cards remain visible behind the loading overlay during refreshes.

## Daily selection and local fallback

- The app selects one Beginner, one Intermediate, and one Advanced sentence from Tatoeba candidates.
- Tatoeba results and daily selections are stored in IndexedDB. The candidate pool is cached for up to eight hours; a saved daily set is reused for the rest of the day.
- When the cached pool lacks a usable level, the app makes one fresh random request. If the API is unavailable or there are not enough candidates passing the filters, it uses the curated local entries in `data/sentences.json` for missing levels.
- `Pick another set` chooses unused candidates, refreshes the Tatoeba sample once when needed, and archives the newly selected sentences.
- The Sentence Collection is also used by the similarity filter to reduce repeated topics, wording, and sentence structures.
- **Reset used sentence pool** starts a new local rotation cycle. Previously saved vocabulary, sentence archive, and quiz history are not deleted.

The local fallback bank currently contains 60 curated sentences (20 per level). It is not the primary source when Tatoeba returns sufficient candidates.

## Word cards

When a word is clicked, the app attempts to retrieve:

- Indonesian meaning using MyMemory;
- part of speech, English definition, phonetics, and available audio using Free Dictionary API;
- synonyms using Free Dictionary API and Datamuse.

The result is cached in the local Vocabulary Collection. Reopening a cached card does not need to call providers again.

## Quiz

- At least 3 vocabulary cards are required.
- The quiz uses 3–10 different cards per attempt.
- At 10 questions, the intended distribution is 4 meaning, 3 synonym, and 3 part-of-speech questions. If not enough cards have synonyms, missing synonym slots are reassigned to meaning questions.
- Quiz score, date, question text, options, selected answer, correct answer, and correctness are saved locally.

## Backup and migration

Use **Settings → Backup all data** to export vocabulary, sentence archive, and quiz history as JSON. Use **Import backup** to restore or merge data. The app reuses the existing `daily-english-db` IndexedDB stores and does not delete existing records when opening this version.

## Provider testing

Use **Settings → Test providers** to test Tatoeba, Free Dictionary API, Datamuse, and MyMemory from the current browser. Provider availability may differ by network, browser privacy settings, CORS policy, or service limits. A failed provider test does not erase cached material or local collections.

## Frontend structure

The frontend is split into three assets for easier maintenance and browser caching:

- `index.html` — semantic page structure and modal shells.
- `styles.css` — responsive visual system, layout, components, and mobile navigation.
- `app.js` — application logic, API requests, IndexedDB, vocabulary, sentence archive, and quizzes.

No CSS or JavaScript is embedded in the HTML. The app uses system fonts and no external UI framework, icon font, or CSS framework, keeping the first render lightweight.

### Responsive behavior

- Desktop: centered content, horizontal primary navigation, three-column daily lesson cards.
- Tablet: compact navigation, two-column lesson layout, full-width advanced card.
- Mobile: single-column content, fixed bottom navigation with safe-area spacing, and bottom-sheet dialogs.
- Reduced-motion preferences are respected.



## Context-aware phrase learning

The Word Explorer can treat a meaningful multi-word expression as one clickable vocabulary unit instead of translating each token independently. Examples include:

- `there` = sana/di sana and `are` = bentuk kata kerja `be`, while `there are` is grouped and translated as **ada** (existential construction).
- `learn` = belajar/mempelajari; `learn to` is grouped as **belajar untuk melakukan sesuatu**. `learned` is not automatically translated as `dipelajari`; that passive meaning is used only when the sentence context indicates a passive construction such as `was learned`.
- `need to` = perlu/harus melakukan sesuatu; `have to` = harus/wajib melakukan sesuatu.
- `the teacher` = guru itu; the article and noun are explained together as a noun phrase.

Recognized expressions receive one dashed-underlined clickable control. The vocabulary card shows the phrase-level meaning, phrase type, and a component breakdown explaining the role of each part. Individual words outside a recognized phrase remain clickable. The phrase vocabulary category can be filtered separately and phrase cards can be used in quizzes.

The phrase matcher is deliberately curated and grammar-pattern based; it does not claim to recognize every possible English expression. New expressions can be added to the local phrase glossary in `app.js`. Vocabulary enrichment records use version 5. Older cached cards are refreshed when opened again, preserving their contexts, collection history, and mastered status.

## Translation accuracy and phrase grouping

Word Explorer uses a context-first translation policy:

- A reviewed Indonesian gloss takes priority over an external machine translation.
- The app does **not** translate an English dictionary definition and then present that paraphrase as the Indonesian meaning.
- When a recognized expression has a unit meaning, the entire expression is one clickable vocabulary item. Its component words are not separately highlighted inside that unit.
- Phrase meanings are concise Indonesian translations, not grammar explanations. The phrase type is shown separately.
- English definitions, when available, remain a separate field and are never substituted for the Indonesian translation.

Reviewed examples include:

| English unit | Indonesian translation |
|---|---|
| `discuss` | membahas |
| `sweeping the floor` | menyapu lantai |
| `studying foreign languages` | mempelajari bahasa asing |
| `husband's brother` | saudara laki-laki suami |
| `my husband's brother` | saudara laki-laki suami saya |
| `used to` | dulu biasa |
| `learn to` | belajar untuk |
| `need to` | perlu |
| `have to` | harus |
| `there are` | ada |
| `the teacher` | guru itu |

Possessive kinship phrases such as `husband's brother` are treated as one noun phrase. A standalone `brother` is translated as **saudara laki-laki**, without assuming whether the person is older or younger.

Inflected forms are handled separately from their base forms. For example, `studying` is marked as an `-ing` form: as a progressive participle it can be translated as **sedang belajar**, while as a gerund it is treated as a noun and translated as **kegiatan belajar**. The grammatical form is shown separately from the Indonesian gloss.

The local glossary and recognized phrase translations are preferred for known expressions. External translation is only a fallback for expressions not yet covered by the reviewed glossary; such results should be treated as provisional until reviewed. Synonyms for curated entries are deliberately restricted to a short, part-of-speech-compatible list. The app prefers showing no synonym over showing an unrelated one.

Vocabulary records with an older enrichment version are refreshed on startup when a reviewed local entry is available. If an older single-word card was saved from a sentence that contains a recognized phrase, opening that card resolves it to the phrase and consolidates the old card when it has no other saved contexts.

## Word Explorer: article grouping and multiple senses (v8)

- Definite articles are grouped with the noun phrase they determine; `the` is not treated as an independent Indonesian word.
- Human noun phrases use natural Indonesian forms such as `the author` → `sang penulis` and `the teacher` → `sang guru`.
- Coordinated adjective phrases are kept together, for example `the moral and material interests`.
- The reviewed phrase `the right to` is translated as `hak untuk`.
- Polysemous words such as `right` use context-sensitive senses. When the context is ambiguous, the card lists the available Indonesian meanings with their parts of speech instead of choosing one arbitrary dictionary sense.
- Existing standalone article cards are migrated into phrase cards where their saved sentence contexts allow it. Existing vocabulary, sentences, quiz history, and mastery state are retained.
