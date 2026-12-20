-- =====================================================================
-- Vice City Almanac · knowledge base schema
-- The single source of the database's shape. tools/build.py executes it,
-- loads data/ into it and exports js/kb.js and js/kb-schema.js from it.
-- How the build works and what every chk_/warn_ view means:
-- tools/README.md. Design rationale (round 1, git-ignored):
-- docs/concept/round1/data-architecture.md.
--
-- Target: SQLite >= 3.37 (STRICT tables, window functions, JSON).
-- Tested with Python 3.14 stdlib sqlite3 (SQLite 3.50.4) and
-- PRAGMA foreign_keys = ON. The connection must turn foreign keys on
-- itself; SQLite does not store that setting in the file. Load in one
-- transaction with PRAGMA defer_foreign_keys = ON: subtypes reference
-- each other (a mission's giver, a chapter's last mission).
--
-- Changes since the round 1 draft (overseer rulings and amendments of
-- 2026-12-06, and what the first real data showed):
--   claim.action, action_spoiler, spoils_until_chapter,
--   spoils_until_mission_id and v_claim_spoils_until; source.key;
--   missable.recover_how and miss_recovery reload-only; audience set
--   without midgame; entity type resource; cheat.unlock_requirement;
--   run_kind initial; D-009 (relayed tier 3 counts up to anecdotal) in
--   v_claim_evidence; location_service is free text (the data mixes
--   services, prices and membership fees); control_binding.platform may
--   be NULL (D-pad inputs are the same on both consoles);
--   setting.value_range for slider settings; control.action (v1 controls
--   are one entity per platform); chk_published_guide_cites_stub and
--   chk_spoils_until_before_window; chk_recommendation_not_an_option became
--   warn_ (real recommendations qualify an option: 'Jog or Run').
-- Round 3 (schema version 2): a lead whose only links are `mentions`
--   grades as lead (a pointer worth chasing, not evidence) and passes
--   chk_claim_without_support; every other status still needs a
--   supporting link. missable.stakes (lookup miss_stakes: what missing
--   it costs) and missable.replaceable_by; claim_source.basis (lookup
--   evidence_basis: how the source knows, separate from its tier).
--   Guides, checklists, disputes, redirects and relations already had
--   their tables; the build now loads them.
--
-- Conventions
--   * Table names singular snake_case. Every table is STRICT.
--   * Knowledge objects (claim, entity, source, dispute, guide, ...)
--     have an INTEGER surrogate primary key named <table>_id plus a
--     permanent natural key (`key`, or `url` for source). The natural
--     key is the public identity: URLs, localStorage and authoring files
--     use it, never the integer.
--   * Lookup tables have (code, label, sort_order, note). Columns that
--     point at a lookup are named for the concept (kind, status, tier),
--     columns that point at a surrogate end in _id.
--   * Dates are ISO TEXT ending in _on, validated with date(x) IS x.
--     Booleans are INTEGER 0/1 named is_*; NULL means "unknown", which
--     the research contract requires us to be able to say.
--   * Views named v_* are front-end and export shapes. Views named
--     chk_* are integrity checks that must return zero rows for a build
--     to pass; warn_* views are printed but do not fail the build.
--
-- Vocabulary policy: every enumerated vocabulary is a lookup table, so
-- it carries a label and an order the UI can render, the export ships
-- it, and adding a value is a data change, not a migration. CHECK
-- constraints are used only for shape: booleans, ranges, date formats,
-- key formats, exclusive arcs, and two structural discriminators that
-- are never shown to a reader (guide_block.block_kind, *.state).
-- Lookups fixed by the research contract are seeded here; game-content
-- lookups that grow with research are seeded by the build from
-- data/vocab.json (they are marked "seeded from data").
-- =====================================================================

PRAGMA user_version = 11;   -- schema version; bump on any DDL change

CREATE TABLE schema_info (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

INSERT INTO schema_info (key, value) VALUES
  ('schema_version', '1'),
  ('intake_format',  '1'),
  ('min_sqlite',     '3.37.0');
-- The build adds 'data_as_of' (latest research_run.ended_on) and
-- 'input_digest' (sha256 of the sorted authoring files). Never a wall
-- clock time: that would break byte-identical builds.


-- =====================================================================
-- 1. LOOKUP TABLES (controlled vocabularies)
-- =====================================================================

-- Research domains (economy, arsenal, ...). Seeded from data: one per
-- authoring file stem. Claim keys are prefixed with their domain.
CREATE TABLE domain (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

CREATE TABLE source_tier (
  code       INTEGER PRIMARY KEY CHECK (code BETWEEN 1 AND 5),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO source_tier (code, label, sort_order, note) VALUES
  (1, 'Rockstar',              1, 'Newswire, Support, official patch notes, in-game Help as quoted by a named source'),
  (2, 'Established outlet',    2, 'Outlets and guide makers with hands-on testing'),
  (3, 'First-hand community',  3, 'Reddit, GTAForums, YouTube creators, crowd-edited wikis'),
  (4, 'Derivative or unknown', 4, 'SEO single-topic sites, aggregators. Agreement among them is not corroboration'),
  (5, 'Machine synthesis',     5, 'LLM reports. Leads only');

CREATE TABLE source_kind (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO source_kind (code, label, sort_order) VALUES
  ('official',      'Official',       1),
  ('patch-notes',   'Patch notes',    2),
  ('review',        'Review',         3),
  ('guide',         'Guide',          4),
  ('news',          'News',           5),
  ('database',      'Database',       6),
  ('wiki',          'Wiki',           7),
  ('forum-thread',  'Forum thread',   8),
  ('forum-comment', 'Forum comment',  9),
  ('video',         'Video',         10),
  ('llm-report',    'LLM report',    11);

-- How the source knows what it says: evidence quality, as distinct from
-- the source's reputation (tier). Null until a run records it.
CREATE TABLE evidence_basis (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO evidence_basis (code, label, sort_order, note) VALUES
  ('official',  'Official',            1, 'The developer says so'),
  ('tested',    'Tested',              2, 'A described, repeatable test'),
  ('observed',  'Observed, recorded',  3, 'First-hand, documented with video or screenshots'),
  ('testimony', 'Testimony',           4, 'First-hand, undocumented'),
  ('inference', 'Inference',           5, 'Reasoned from other facts'),
  ('assertion', 'Assertion',           6, 'Stated without support');

-- How a passage was seen. Only 'read' counts toward evidence above lead.
-- 'refused' (D-054): the site refuses automated readers and a tool reached
-- the page anyway; the link is kept for the record and never counts.
CREATE TABLE access_mode (
  code              TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label             TEXT NOT NULL,
  sort_order        INTEGER NOT NULL UNIQUE,
  note              TEXT,
  counts_as_evidence INTEGER NOT NULL CHECK (counts_as_evidence IN (0, 1))
) STRICT;

INSERT INTO access_mode (code, label, sort_order, counts_as_evidence, note) VALUES
  ('read',    'Read in full',          1, 1, 'Opened the page and read the passage'),
  ('snippet', 'Search snippet only',   2, 0, 'Saw only a search-engine summary'),
  ('relay',   'Relayed by a tool',     3, 0, 'Another tool or model reported it'),
  ('refused', 'Not read: the site refuses automated readers', 4, 0, 'A tool reached the page against the site''s refusal (D-054); kept for the record, never counted');

CREATE TABLE stance (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO stance (code, label, sort_order) VALUES
  ('supports',    'Supports',    1),
  ('contradicts', 'Contradicts', 2),
  ('mentions',    'Mentions',    3);

-- Where a tier 3 source lives. Seeded with the obvious ones; the build
-- may add more from data/vocab.json.
CREATE TABLE community_platform (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO community_platform (code, label, sort_order) VALUES
  ('reddit',    'Reddit',     1),
  ('gtaforums', 'GTAForums',  2),
  ('youtube',   'YouTube',    3),
  ('x',         'X',          4),
  ('tiktok',    'TikTok',     5),
  ('twitch',    'Twitch',     6),
  ('discord',   'Discord',    7),
  ('wiki',      'Wiki',       8);

CREATE TABLE retrieval_outcome (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO retrieval_outcome (code, label, sort_order, note) VALUES
  ('ok',        'Retrieved',         1, NULL),
  ('changed',   'Content changed',   2, 'Page edited since the previous retrieval'),
  ('moved',     'Moved',             3, 'Redirected; canonical URL kept'),
  ('gone',      'Gone',              4, '404, deleted post or removed video'),
  ('paywalled', 'Paywalled',         5, NULL),
  ('blocked',   'Blocked',           6, 'Could not be fetched by the agent');

CREATE TABLE claim_kind (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO claim_kind (code, label, sort_order, note) VALUES
  ('fact',           'Fact',           1, 'A hard property of the game'),
  ('mechanic',       'Mechanic',       2, 'How a system behaves'),
  ('hidden-feature', 'Hidden feature', 3, NULL),
  ('tip',            'Tip',            4, NULL),
  ('strategy',       'Strategy',       5, NULL),
  ('warning',        'Warning',        6, 'A mistake to avoid'),
  ('exploit',        'Exploit',        7, 'Glitch or unintended trick'),
  ('bug',            'Bug',            8, NULL),
  ('recommendation', 'Recommendation', 9, 'A preference call, such as a settings value'),
  ('sentiment',      'Sentiment',     10, 'What the community thinks or argues about'),
  ('rumour',         'Rumour',        11, NULL),
  ('easter-egg',     'Easter egg',    12, NULL),
  ('meta',           'Meta',          13, 'About the game as a product: release, patches, platforms'),
  ('open-question',  'Open question', 14, 'What is known, and the part that no source read so far documents');

-- evidence_rank orders the four evidence grades; the three lifecycle
-- statuses have no rank (their evidence grade is derived separately,
-- see v_claim_evidence, so "patched, was confirmed" is not lost).
CREATE TABLE claim_status (
  code          TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label         TEXT NOT NULL,
  sort_order    INTEGER NOT NULL UNIQUE,
  note          TEXT,
  evidence_rank INTEGER UNIQUE CHECK (evidence_rank BETWEEN 1 AND 4),
  is_lifecycle  INTEGER NOT NULL CHECK (is_lifecycle IN (0, 1)),
  CHECK ((evidence_rank IS NULL) = (is_lifecycle = 1))
) STRICT;

INSERT INTO claim_status (code, label, sort_order, evidence_rank, is_lifecycle, note) VALUES
  ('confirmed', 'Confirmed', 1, 4,    0, 'Tier 1, or two independent tier 2, or tier 2 plus first-hand tier 3'),
  ('reported',  'Reported',  2, 3,    0, 'One tier 2, or two independent tier 3'),
  ('anecdotal', 'Anecdotal', 3, 2,    0, 'A single tier 3, or tier 4 only'),
  ('lead',      'Lead',      4, 1,    0, 'Tier 5 only, or snippet/relay/refused access only'),
  ('disputed',  'Disputed',  5, NULL, 1, 'Credible sources contradict each other'),
  ('patched',   'Patched',   6, NULL, 1, 'Was true; a named update changed it'),
  ('debunked',  'Debunked',  7, NULL, 1, 'Checked and false; kept because people arrive believing it');

CREATE TABLE spoiler_grade (
  code       INTEGER PRIMARY KEY CHECK (code BETWEEN 0 AND 3),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO spoiler_grade (code, label, sort_order, note) VALUES
  (0, 'None',     0, 'How things work: mechanics, settings, prices. Nothing is named'),
  (1, 'Light',    1, 'A name or a timing: what a mission is called, when something unlocks. Shown at every limit once the reader has reached its chapter'),
  (2, 'Moderate', 2, 'A story event is implied. Held until the reader has played past it'),
  (3, 'Heavy',    3, 'Plot outcomes, deaths, endings. Held until the reader has finished');

CREATE TABLE impact_level (
  code       INTEGER PRIMARY KEY CHECK (code BETWEEN 1 AND 3),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO impact_level (code, label, sort_order) VALUES
  (1, 'Nice to know',          1),
  (2, 'Useful',                2),
  (3, 'Changes how you play',  3);

CREATE TABLE audience (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

-- 'midgame' was dropped (overseer, 2026-12-06): position is carried by
-- the chapter window. The build drops it from intake and counts it.
INSERT INTO audience (code, label, sort_order, note) VALUES
  ('beginner',      'New-player essential', 1, 'Matters before or in the first hours'),
  ('casual',        'Casual',               2, 'Quality of life and hidden features'),
  ('optimiser',     'Optimiser',            3, 'Meta, routines, exploits'),
  ('completionist', 'Completionist',        4, 'Missables, collectibles, trophies'),
  ('curious',       'Curious reader',       5, 'Discourse, debates, myths');

-- NULL platform on a claim means "both". Bindings name one platform.
CREATE TABLE platform (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO platform (code, label, sort_order) VALUES
  ('ps5',  'PlayStation 5',     1),
  ('xbox', 'Xbox Series X|S',   2);

-- What a re-check found.
CREATE TABLE check_outcome (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO check_outcome (code, label, sort_order, note) VALUES
  ('initial',      'First recorded',   1, 'The run that created the claim'),
  ('held',         'Still holds',      2, 'Re-checked, nothing changed'),
  ('strengthened', 'Strengthened',     3, 'Better or more evidence; status may rise'),
  ('weakened',     'Weakened',         4, 'Evidence lost or contradicted; status may fall'),
  ('revised',      'Revised',          5, 'Wording, numbers or conditions corrected'),
  ('patched',      'Patched',          6, 'A game update changed it'),
  ('refuted',      'Refuted',          7, 'Shown false'),
  ('unverifiable', 'Could not verify', 8, 'Sources gone or unreachable this run');

CREATE TABLE run_kind (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO run_kind (code, label, sort_order, note) VALUES
  ('initial',      'Initial research', 1, 'The first research round that created the base'),
  ('sweep',        'Research sweep',   2, 'New claims for one or more domains'),
  ('recheck',      'Re-check',         3, 'Revisits existing claims and sources'),
  ('patch-review', 'Patch review',     4, 'Walks a patch''s notes against existing claims'),
  ('editorial',    'Editorial',        5, 'Overseer edits without new research'),
  ('import',       'Import',           6, 'Bulk intake from an earlier format or seed material');

CREATE TABLE claim_relation_type (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO claim_relation_type (code, label, sort_order, note) VALUES
  ('supersedes', 'Supersedes',  1, 'The newer behaviour after a patch or correction'),
  ('refines',    'Refines',     2, 'Adds conditions or numbers to a broader claim'),
  ('duplicates', 'Duplicates',  3, 'Same statement found twice; the target is canonical'),
  ('depends-on', 'Depends on',  4, 'Only true if the target is true'),
  ('works-around', 'Works around', 5, 'A step that gets past the problem in the target note; the source note is the workaround, the target is the problem');

CREATE TABLE patch_effect_kind (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO patch_effect_kind (code, label, sort_order, note) VALUES
  ('introduces',  'Introduced by',  1, 'The claim describes something the patch added'),
  ('changes',     'Changed by',     2, 'Still partly true; numbers or conditions moved'),
  ('invalidates', 'Invalidated by', 3, 'No longer true after the patch'),
  ('survives',    'Survived',       4, 'Explicitly still works after the patch');

CREATE TABLE miss_recovery (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO miss_recovery (code, label, sort_order, note) VALUES
  ('never',         'Gone for this save',     1, 'Needs a new game'),
  ('later-chapter', 'Comes back later',       2, 'Available again in a later chapter'),
  ('post-story',    'Comes back after story', 3, 'Available again in post-story free roam'),
  ('reload-only',   'Reload a save',          4, 'Only by reloading a manual save from before the cutoff'),
  ('unknown',       'Unknown',                5, NULL);

-- What missing it costs, so the app can say 'you missed it, and it does
-- not matter' as plainly as 'this locks a trophy'.
CREATE TABLE miss_stakes (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO miss_stakes (code, label, sort_order, note) VALUES
  ('trophy',     'Trophy or achievement', 1, 'Can lock a trophy or achievement'),
  ('completion', 'Completion',            2, 'Counts toward 100%'),
  ('reward',     'A unique reward',       3, 'A unique item, weapon, vehicle, money or stat boost; completion is unaffected'),
  ('story',      'Story only',            4, 'A scene or optional mission only'),
  ('none',       'Nothing lasting',       5, 'An equivalent is available elsewhere'),
  ('unknown',    'Unknown',               6, NULL);

CREATE TABLE alias_kind (
  code       TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE,
  note       TEXT
) STRICT;

INSERT INTO alias_kind (code, label, sort_order) VALUES
  ('alternate',    'Alternate name', 1),
  ('abbreviation', 'Abbreviation',   2),
  ('community',    'Community name', 3),
  ('misspelling',  'Misspelling',    4),
  ('former',       'Former name',    5);

-- Entity types. subtype_table names the typed table that holds the
-- type's attributes (NULL: the type has none beyond the supertype).
CREATE TABLE entity_type (
  code          TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label         TEXT NOT NULL,
  sort_order    INTEGER NOT NULL UNIQUE,
  note          TEXT,
  subtype_table TEXT,
  -- A kind declared in data/vocab.json (lookups.entity_type, D-067) describes
  -- itself here; the 24 kinds below leave these NULL and the scripts keep their
  -- own tables for them. redact NULL is read as 1: an unknown kind is held.
  plural        TEXT,
  about         TEXT,
  grp           TEXT,
  standin       TEXT,
  redact        INTEGER CHECK (redact IN (0, 1))
) STRICT;

INSERT INTO entity_type (code, label, sort_order, subtype_table) VALUES
  ('chapter',         'Chapter',          1, 'chapter'),
  ('mission',         'Mission',          2, 'mission'),
  ('character',       'Character',        3, 'character'),
  ('region',          'Region',           4, 'region'),
  ('location',        'Location',         5, 'location'),
  ('weapon',          'Weapon',           6, 'weapon'),
  ('gear',            'Gear',             7, 'gear'),
  ('vehicle',         'Vehicle',          8, 'vehicle'),
  ('app',             'Phone app',        9, 'app'),
  ('system',          'System',          10, 'system'),
  ('stat',            'Stat',            11, 'stat'),
  ('activity',        'Activity',        12, 'activity'),
  ('setting',         'Setting',         13, 'setting'),
  ('control',         'Control',         14, 'control'),
  ('collectible-set', 'Collectible set', 15, 'collectible_set'),
  ('collectible',     'Collectible',     16, 'collectible'),
  ('trophy',          'Trophy',          17, 'trophy'),
  ('item',            'Item',            18, 'item'),
  ('cheat',           'Cheat',           19, 'cheat'),
  ('patch',           'Patch',           20, 'patch'),
  ('faction',         'Faction',         21, NULL),
  ('media',           'Media',           22, 'media'),
  ('term',            'Glossary term',   23, NULL),
  ('resource',        'Resource',        24, 'resource');

CREATE TABLE relation_type (
  code          TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label         TEXT NOT NULL,      -- reads from -> to: "unlocks"
  inverse_label TEXT NOT NULL,      -- reads to -> from: "unlocked by"
  sort_order    INTEGER NOT NULL UNIQUE,
  note          TEXT
) STRICT;

INSERT INTO relation_type (code, label, inverse_label, sort_order, note) VALUES
  ('unlocks',         'unlocks',              'unlocked by',          1, NULL),
  ('requires',        'requires',             'required by',          2, NULL),
  ('located-in',      'is located in',        'contains',             3, NULL),
  ('cutoff-before',   'is missable before',   'is a cutoff for',      4, 'Becomes unavailable once the target mission starts or chapter ends'),
  ('available-after', 'is available after',   'opens up',             5, NULL),
  ('played-as',       'is played as',         'plays',                6, NULL),
  ('trains',          'trains',               'is trained by',        7, NULL),
  ('sold-at',         'is sold at',           'sells',                8, NULL),
  ('member-of',       'is a member of',       'has member',           9, NULL),
  ('operates-in',     'operates in',          'is territory of',     10, NULL),
  ('made-by',         'is made by',           'makes',               11, 'A vehicle and the maker whose name it carries (D-067)'),
  ('played-on',       'is played on',         'plays',               12, 'A track and the radio station (or other media) that plays it');

-- Which entity types a relation may join. NULL type = any type.
-- Enforced by triggers on entity_relation (section 5).
CREATE TABLE relation_rule (
  relation_rule_id INTEGER PRIMARY KEY,
  relation_type    TEXT NOT NULL REFERENCES relation_type (code),
  from_type        TEXT REFERENCES entity_type (code),
  to_type          TEXT REFERENCES entity_type (code)
) STRICT;

CREATE UNIQUE INDEX relation_rule_unique
  ON relation_rule (relation_type, COALESCE(from_type, '*'), COALESCE(to_type, '*'));

INSERT INTO relation_rule (relation_type, from_type, to_type) VALUES
  ('unlocks',         NULL,        NULL),
  ('requires',        NULL,        NULL),
  ('located-in',      NULL,        'location'),
  ('located-in',      NULL,        'region'),
  ('cutoff-before',   NULL,        'mission'),
  ('cutoff-before',   NULL,        'chapter'),
  ('available-after', NULL,        'mission'),
  ('available-after', NULL,        'chapter'),
  ('played-as',       'mission',   'character'),
  ('played-as',       'activity',  'character'),
  ('trains',          'activity',  'stat'),
  ('sold-at',         'weapon',    'location'),
  ('sold-at',         'gear',      'location'),
  ('sold-at',         'item',      'location'),
  ('sold-at',         'vehicle',   'location'),
  ('member-of',       'character', 'faction'),
  ('member-of',       'collectible-set', 'collectible-set'),
  ('member-of',       NULL, 'collectible-set'),         -- any kind may belong to a set (D-067)
  ('operates-in',     'faction',   'region'),
  ('operates-in',     'faction',   'location');
-- made-by (vehicle to manufacturer) is a rule in data/vocab.json relation_rule: its
-- to-type is a kind declared in data, seeded after this table (D-067).

-- Game-content vocabularies named by the research contract: seeded.
CREATE TABLE mission_kind (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO mission_kind (code, label, sort_order) VALUES
  ('main', 'Main', 1), ('optional', 'Optional', 2), ('side', 'Side', 3),
  ('stranger', 'Stranger', 4), ('intro', 'Intro', 5);

CREATE TABLE character_role (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO character_role (code, label, sort_order) VALUES
  ('protagonist', 'Protagonist', 1), ('ally', 'Ally', 2), ('antagonist', 'Antagonist', 3),
  ('contact', 'Contact', 4), ('vendor', 'Vendor', 5);

CREATE TABLE location_kind (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO location_kind (code, label, sort_order) VALUES
  ('shop', 'Shop', 1), ('gym', 'Gym', 2), ('safehouse', 'Safehouse', 3), ('range', 'Range', 4),
  ('garage', 'Garage', 5), ('poi', 'Point of interest', 6), ('interior', 'Interior', 7),
  ('service', 'Service', 8), ('hideout', 'Robbery site', 9);

CREATE TABLE gear_category (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO gear_category (code, label, sort_order) VALUES
  ('tool', 'Tool', 1), ('wearable', 'Wearable', 2), ('bag', 'Bag', 3),
  ('consumable', 'Consumable', 4), ('key-item', 'Key item', 5);

CREATE TABLE vehicle_class (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO vehicle_class (code, label, sort_order) VALUES
  ('car', 'Car', 1), ('bike', 'Bike', 2), ('boat', 'Boat', 3),
  ('aircraft', 'Aircraft', 4), ('other', 'Other', 5);

CREATE TABLE media_kind (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO media_kind (code, label, sort_order) VALUES
  ('radio', 'Radio', 1), ('tv', 'TV', 2), ('web', 'Web', 3);

CREATE TABLE control_context (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO control_context (code, label, sort_order) VALUES
  ('on-foot', 'On foot', 1), ('vehicle', 'Vehicle', 2), ('boat', 'Boat', 3),
  ('aircraft', 'Aircraft', 4), ('aiming', 'Aiming', 5), ('phone', 'Phone', 6),
  ('menu', 'Menu', 7);

CREATE TABLE trophy_grade (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO trophy_grade (code, label, sort_order) VALUES
  ('platinum', 'Platinum', 1), ('gold', 'Gold', 2), ('silver', 'Silver', 3), ('bronze', 'Bronze', 4);

CREATE TABLE resource_kind (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO resource_kind (code, label, sort_order) VALUES
  ('official', 'Official', 1), ('community', 'Community', 2), ('database', 'Database', 3),
  ('map', 'Map', 4), ('creator', 'Creator', 5), ('tool', 'Tool', 6);

-- Game-content vocabularies the contract leaves open: seeded from data.
-- data/vocab.json may also add rows to the seeded game-content lookups
-- above (control_context, for example), never to contract lookups.
CREATE TABLE weapon_class (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;

CREATE TABLE activity_kind (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;

CREATE TABLE item_category (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;

-- The escape hatch's register. A long-tail attribute must be declared
-- here (seeded from data/vocab.json) before entity_fact may use it.
-- entity_type NULL: valid on any type.
CREATE TABLE fact_attribute (
  code        TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9_]*' AND code <> ''),
  label       TEXT NOT NULL,
  sort_order  INTEGER NOT NULL UNIQUE,
  note        TEXT,
  entity_type TEXT REFERENCES entity_type (code),
  value_type  TEXT NOT NULL CHECK (value_type IN ('text', 'number', 'boolean')),
  unit        TEXT
) STRICT;


-- =====================================================================
-- 2. RESEARCH RUNS
-- =====================================================================

-- A dated research or editorial pass. Every check, retrieval and new
-- claim belongs to one. key: run-<yyyy-mm-dd>-<slug>.
CREATE TABLE research_run (
  run_id     INTEGER PRIMARY KEY,
  key        TEXT NOT NULL UNIQUE CHECK (key GLOB 'run-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
                                         AND key NOT GLOB '*[^a-z0-9-]*'),
  kind       TEXT NOT NULL REFERENCES run_kind (code),
  started_on TEXT NOT NULL CHECK (date(started_on) IS started_on),
  ended_on   TEXT NOT NULL CHECK (date(ended_on) IS ended_on),
  model      TEXT,            -- e.g. 'Opus 5.5 (high)'; NULL for human editorial runs
  note       TEXT,
  CHECK (ended_on >= started_on)
) STRICT;

CREATE TABLE run_domain (
  run_id INTEGER NOT NULL REFERENCES research_run (run_id) ON DELETE CASCADE,
  domain TEXT NOT NULL REFERENCES domain (code),
  PRIMARY KEY (run_id, domain)
) STRICT;


-- =====================================================================
-- 3. SOURCES
-- =====================================================================

CREATE TABLE publisher (
  publisher_id INTEGER PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9-]*' AND key <> ''),
  name         TEXT NOT NULL UNIQUE,
  default_tier INTEGER REFERENCES source_tier (code),   -- hint; warn_ view flags sources that differ
  site         TEXT,                                     -- host, e.g. 'www.powerpyx.com'
  note         TEXT
) STRICT;

-- A subreddit, a forum board, a YouTube channel.
CREATE TABLE community (
  community_id INTEGER PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9:-]*' AND key <> ''),
  platform     TEXT NOT NULL REFERENCES community_platform (code),
  name         TEXT NOT NULL,                            -- 'r/GTA6'
  UNIQUE (platform, name)
) STRICT;

-- Intrinsic, time-independent facts about a source. When and how we
-- read it is source_retrieval; how popular it was is source_metric.
-- key: short route-safe slug (#/sources/<key>) the build derives from
-- the URL alone: site label + slug of the last meaningful path segment,
-- with a 6-character hash suffix only when two URLs collide.
CREATE TABLE source (
  source_id         INTEGER PRIMARY KEY,
  url               TEXT NOT NULL UNIQUE CHECK (url GLOB 'http*://*' AND url NOT GLOB '*[ ]*'),
  key               TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9-]*' AND key <> ''),
  title             TEXT NOT NULL,
  publisher_id      INTEGER NOT NULL REFERENCES publisher (publisher_id),
  kind              TEXT NOT NULL REFERENCES source_kind (code),
  tier              INTEGER NOT NULL REFERENCES source_tier (code),
  author            TEXT,
  published_on      TEXT CHECK (published_on IS NULL OR date(published_on) IS published_on),
  community_id      INTEGER REFERENCES community (community_id),
  copy_of_source_id INTEGER REFERENCES source (source_id), -- syndication or SEO copy; copies are not independent
  note              TEXT,
  -- D-060: the headline's own spoiler grade, and the chapter it belongs to.
  -- Above the reader's limit, the title and both links are held, as for a
  -- held name. 0 (the default) leaves the title to the redactor alone.
  title_spoiler     INTEGER NOT NULL DEFAULT 0 CHECK (title_spoiler BETWEEN 0 AND 3),
  title_chapter     INTEGER CHECK (title_chapter IS NULL OR title_chapter BETWEEN 1 AND 5),
  -- The address's own grade, apart from the headline's: for a URL or key
  -- that states something ahead of a reader under an innocent title. Above
  -- the reader's limit both links are held and the title still prints. Per
  -- address, so a title shared with other rows is not held with it.
  address_spoiler   INTEGER NOT NULL DEFAULT 0 CHECK (address_spoiler BETWEEN 0 AND 3),
  address_chapter   INTEGER CHECK (address_chapter IS NULL OR address_chapter BETWEEN 1 AND 5),
  CHECK (community_id IS NULL OR tier = 3),               -- contract: community is only for tier 3
  CHECK ((kind = 'llm-report') = (tier = 5)),             -- machine synthesis is tier 5 and only tier 5
  CHECK (copy_of_source_id IS NULL OR copy_of_source_id <> source_id)
) STRICT;

-- One row per source per run that read it. The intake's `retrieved`
-- and source-level `access` land here.
CREATE TABLE source_retrieval (
  source_id    INTEGER NOT NULL REFERENCES source (source_id) ON DELETE CASCADE,
  run_id       INTEGER NOT NULL REFERENCES research_run (run_id),
  retrieved_on TEXT NOT NULL CHECK (date(retrieved_on) IS retrieved_on),
  access       TEXT NOT NULL REFERENCES access_mode (code),
  outcome      TEXT NOT NULL DEFAULT 'ok' REFERENCES retrieval_outcome (code),
  note         TEXT,
  PRIMARY KEY (source_id, run_id)
) STRICT;

-- Community metrics are observations at a date, not properties.
CREATE TABLE source_metric (
  source_id     INTEGER NOT NULL REFERENCES source (source_id) ON DELETE CASCADE,
  observed_on   TEXT NOT NULL CHECK (date(observed_on) IS observed_on),
  run_id        INTEGER NOT NULL REFERENCES research_run (run_id),
  score         INTEGER CHECK (score IS NULL OR score >= -1000000),
  comment_count INTEGER CHECK (comment_count IS NULL OR comment_count >= 0),
  view_count    INTEGER CHECK (view_count IS NULL OR view_count >= 0),
  PRIMARY KEY (source_id, observed_on),
  CHECK (score IS NOT NULL OR comment_count IS NOT NULL OR view_count IS NOT NULL)
) STRICT;


-- =====================================================================
-- 4. ENTITIES: supertype
-- =====================================================================

-- Every thing in the game claims can be about. key is '<type>:<slug>',
-- permanent. A stub is a row the build created for a key that some file
-- referenced but no file defined (see warn_stub_entity).
CREATE TABLE entity (
  entity_id      INTEGER PRIMARY KEY,
  key            TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9:-]*'),
  entity_type    TEXT NOT NULL REFERENCES entity_type (code),
  name           TEXT NOT NULL,
  summary        TEXT,
  spoiler        INTEGER NOT NULL DEFAULT 0 REFERENCES spoiler_grade (code),
  chapter_number INTEGER REFERENCES chapter (number) DEFERRABLE INITIALLY DEFERRED,
  domain         TEXT REFERENCES domain (code),      -- owning authoring file; NULL for stubs
  is_stub        INTEGER NOT NULL DEFAULT 0 CHECK (is_stub IN (0, 1)),
  -- "Cannot be missed" (schema 8): the note tied to this entry that says so
  -- in terms (authored `missable: {"never": "<claim key>"}`). NULL, the
  -- usual case, says nothing; a bare `missable: false` stays NULL.
  not_missable_claim_id INTEGER REFERENCES claim (claim_id),
  UNIQUE (entity_id, entity_type),                   -- target of the subtype FKs
  CHECK (substr(key, 1, length(entity_type) + 1) = entity_type || ':'
         AND length(key) > length(entity_type) + 1),
  CHECK (is_stub = 1 OR (summary IS NOT NULL AND domain IS NOT NULL))
) STRICT;

CREATE TABLE entity_alias (
  entity_id INTEGER NOT NULL REFERENCES entity (entity_id) ON DELETE CASCADE,
  alias     TEXT NOT NULL,
  kind      TEXT NOT NULL DEFAULT 'alternate' REFERENCES alias_kind (code),
  PRIMARY KEY (entity_id, alias)
) STRICT;

-- The intake entity's own `sources` list.
CREATE TABLE entity_source (
  entity_id INTEGER NOT NULL REFERENCES entity (entity_id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES source (source_id),
  PRIMARY KEY (entity_id, source_id)
) STRICT;

-- Old keys that must keep resolving (renames, merges). localStorage and
-- shared links hold natural keys; the client follows these.
CREATE TABLE entity_redirect (
  old_key    TEXT PRIMARY KEY CHECK (old_key NOT GLOB '*[^a-z0-9:-]*'),
  entity_id  INTEGER NOT NULL REFERENCES entity (entity_id),
  retired_on TEXT NOT NULL CHECK (date(retired_on) IS retired_on),
  reason     TEXT
) STRICT;

-- Pictures of an entry (D-078, fair use; docs: the image policy). One row per
-- file under assets/img/; the build fails on a row without its file or a
-- file without its row, so any image comes down by deleting both in one
-- commit. A picture can show more than the entry's name does (another
-- person, a later place), so it carries its own grade and chapter, never
-- below its entry's; the visibility rule tests it as it tests an entry
-- (js/profile.js, vis.image). What it shows and why it is used stay in
-- data/images.json: the export carries only what the page draws.
CREATE TABLE entity_image (
  image_id       INTEGER PRIMARY KEY,
  key            TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9-]*' AND key <> ''),
  entity_id      INTEGER NOT NULL REFERENCES entity (entity_id) ON DELETE CASCADE,
  ordinal        INTEGER NOT NULL CHECK (ordinal BETWEEN 1 AND 2),
  file           TEXT NOT NULL UNIQUE CHECK (file NOT GLOB '*[^a-z0-9.-]*' AND file GLOB '*.webp'),
  width          INTEGER NOT NULL CHECK (width BETWEEN 1 AND 480),
  height         INTEGER NOT NULL CHECK (height BETWEEN 1 AND 480),
  bytes          INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 61440),
  alt            TEXT NOT NULL CHECK (length(alt) > 0),
  credit         TEXT NOT NULL CHECK (length(credit) > 0),
  source_page    TEXT NOT NULL CHECK (source_page GLOB 'https://*'),
  spoiler        INTEGER NOT NULL DEFAULT 0 REFERENCES spoiler_grade (code),
  chapter_number INTEGER REFERENCES chapter (number) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE (entity_id, ordinal)
) STRICT;


-- =====================================================================
-- 5. ENTITY SUBTYPES
-- Each subtype row is keyed by entity_id and carries a constant
-- entity_type column so the composite FK guarantees a mission row can
-- only hang off a mission entity. Typed references between entities
-- (a mission's giver, a location's region) point at the subtype table,
-- so the FK itself enforces the target's type.
-- =====================================================================

CREATE TABLE chapter (
  entity_id            INTEGER PRIMARY KEY,
  entity_type          TEXT NOT NULL DEFAULT 'chapter' CHECK (entity_type = 'chapter'),
  number               INTEGER NOT NULL UNIQUE CHECK (number BETWEEN 0 AND 20),
  ends_with_mission_id INTEGER REFERENCES mission (entity_id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- Protagonist is a played-as relation; unlocks are relations; missable
-- is a row in `missable`. Only single-valued facts stay here.
CREATE TABLE mission (
  entity_id              INTEGER PRIMARY KEY,
  entity_type            TEXT NOT NULL DEFAULT 'mission' CHECK (entity_type = 'mission'),
  kind                   TEXT REFERENCES mission_kind (code),
  story_order            INTEGER CHECK (story_order IS NULL OR story_order > 0),
  giver_id               INTEGER REFERENCES character (entity_id),
  is_point_of_no_return  INTEGER CHECK (is_point_of_no_return IN (0, 1)),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- first_chapter in the intake maps to entity.chapter_number.
CREATE TABLE character (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'character' CHECK (entity_type = 'character'),
  role        TEXT REFERENCES character_role (code),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE region (
  entity_id        INTEGER PRIMARY KEY,
  entity_type      TEXT NOT NULL DEFAULT 'region' CHECK (entity_type = 'region'),
  parent_region_id INTEGER REFERENCES region (entity_id),
  CHECK (parent_region_id IS NULL OR parent_region_id <> entity_id),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE location (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'location' CHECK (entity_type = 'location'),
  region_id   INTEGER REFERENCES region (entity_id),
  kind        TEXT REFERENCES location_kind (code),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- Free text in intake order. The first data mixes services ('ammo'),
-- stock tiers, slot counts and membership prices, so it is not yet a
-- vocabulary; normalise in an editorial pass, then make it a lookup.
CREATE TABLE location_service (
  location_id INTEGER NOT NULL REFERENCES location (entity_id) ON DELETE CASCADE,
  ordinal     INTEGER NOT NULL CHECK (ordinal > 0),
  service     TEXT NOT NULL,
  PRIMARY KEY (location_id, ordinal)
) STRICT;

-- What a robbery site holds, one row per valuable, in the order a reader
-- meets them. Every row rests on a claim: the row is a structured reading
-- of that claim, never a second source of truth, and the page shows it
-- only when the visibility rule shows the claim. A code is recorded only
-- when it is the same in every game; a code the game draws per save has
-- code_varies = 1 and code_clue says where the game shows it.
CREATE TABLE valuable_open_method (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO valuable_open_method (code, label, sort_order, note) VALUES
  ('code',       'Keypad code',     1, 'A safe or door that takes a number.'),
  ('break-open', 'Break it open',   2, 'Forced by hand or with a tool; no code.'),
  ('explosive',  'Explosive',       3, 'Blown open.'),
  ('snap-gun',   'Snap gun',        4, 'A lock the snap gun opens.'),
  ('staff',      'Threaten staff',  5, 'Someone on site gives up the code or opens it.'),
  ('none',       'Nothing needed',  6, 'In the open; pick it up.');

-- What a figure on a row is a figure of. A row carries a figure only when
-- it is that row's own: the cash found inside this container, or what this
-- item sells for. A whole-site estimate belongs to the site's notes.
CREATE TABLE valuable_value_basis (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO valuable_value_basis (code, label, sort_order, note) VALUES
  ('container', 'Cash inside', 1, 'Cash found in this safe, box or stash.'),
  ('item',      'Sells for',   2, 'What this item or vehicle sells for.');

-- A row with no figure of its own can still point at the note that gives a
-- figure nearby, and say what that figure is, so the page never passes a
-- whole-site estimate off as the row's.
CREATE TABLE valuable_note_kind (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;
INSERT INTO valuable_note_kind (code, label, sort_order, note) VALUES
  ('site-estimate', 'A note gives a figure for the whole site', 1, 'A map take or a job payout for the whole place.'),
  ('other-row',     'A note gives another item''s figure',      2, 'The note prices a different valuable at this place.'),
  ('combined',      'A note gives a combined figure',           3, 'One figure for this and another valuable together.');

CREATE TABLE location_valuable (
  location_id    INTEGER NOT NULL REFERENCES location (entity_id) ON DELETE CASCADE,
  ordinal        INTEGER NOT NULL CHECK (ordinal > 0),
  item_entity_id INTEGER REFERENCES entity (entity_id),   -- a weapon, vehicle, item; NULL for a safe or a stash
  label          TEXT,                                    -- 'Office safe' when there is no entity
  where_text     TEXT,                                    -- where it sits, our words
  opens_by       TEXT REFERENCES valuable_open_method (code),
  code           TEXT CHECK (code IS NULL OR (code <> '' AND code NOT GLOB '*[^0-9]*')),
  code_varies    INTEGER NOT NULL DEFAULT 0 CHECK (code_varies IN (0, 1)),
  code_clue      TEXT,                                    -- where the game shows the code
  value_low      INTEGER CHECK (value_low IS NULL OR value_low >= 0),
  value_high     INTEGER CHECK (value_high IS NULL OR value_high >= 0),
  value_basis    TEXT REFERENCES valuable_value_basis (code),   -- what the figure is a figure of
  value_claim_id INTEGER REFERENCES claim (claim_id),           -- the note that states the figure, when not the row's own
  value_note_kind TEXT REFERENCES valuable_note_kind (code),    -- no figure on the row: what the figure in value_claim's note is
  is_key         INTEGER NOT NULL DEFAULT 1 CHECK (is_key IN (0, 1)),
  claim_id       INTEGER NOT NULL REFERENCES claim (claim_id),
  PRIMARY KEY (location_id, ordinal),
  CHECK (item_entity_id IS NOT NULL OR label IS NOT NULL),
  CHECK (code IS NULL OR code_varies = 0),
  CHECK (value_low IS NULL OR value_high IS NULL OR value_high >= value_low)
) STRICT;

CREATE TABLE weapon (
  entity_id        INTEGER PRIMARY KEY,
  entity_type      TEXT NOT NULL DEFAULT 'weapon' CHECK (entity_type = 'weapon'),
  weapon_class     TEXT REFERENCES weapon_class (code),
  is_unique        INTEGER CHECK (is_unique IN (0, 1)),
  base_weapon_id   INTEGER REFERENCES weapon (entity_id),
  acquisition      TEXT,                 -- how to get it, our words
  preinstalled     TEXT,                 -- attachments it comes with
  is_carried_over  INTEGER CHECK (is_carried_over IN (0, 1)),  -- survives chapter transitions
  CHECK (base_weapon_id IS NULL OR base_weapon_id <> entity_id),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE gear (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'gear' CHECK (entity_type = 'gear'),
  category    TEXT REFERENCES gear_category (code),
  unlock_how  TEXT,
  usage       TEXT,                      -- intake attr `use`
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- The game's Standout sets ("Ultra-Luxe", "Mudder"): seeded from
-- data/vocab.json lookups.standout_set, so a set is added by data.
CREATE TABLE standout_set (
  code TEXT PRIMARY KEY CHECK (code NOT GLOB '*[^a-z0-9-]*' AND code <> ''),
  label TEXT NOT NULL, sort_order INTEGER NOT NULL UNIQUE, note TEXT
) STRICT;

-- A Standout is its own entry, like a unique weapon: is_standout, the
-- base model it is built on (when that model has an entry) and its set.
CREATE TABLE vehicle (
  entity_id       INTEGER PRIMARY KEY,
  entity_type     TEXT NOT NULL DEFAULT 'vehicle' CHECK (entity_type = 'vehicle'),
  vehicle_class   TEXT REFERENCES vehicle_class (code),
  acquisition     TEXT,
  is_standout     INTEGER CHECK (is_standout IN (0, 1)),
  base_vehicle_id INTEGER REFERENCES vehicle (entity_id),
  standout_set    TEXT REFERENCES standout_set (code),
  CHECK (base_vehicle_id IS NULL OR base_vehicle_id <> entity_id),
  CHECK (is_standout = 1 OR (base_vehicle_id IS NULL AND standout_set IS NULL)),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE app (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'app' CHECK (entity_type = 'app'),
  unlock_how  TEXT,
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE app_function (
  app_id      INTEGER NOT NULL REFERENCES app (entity_id) ON DELETE CASCADE,
  ordinal     INTEGER NOT NULL CHECK (ordinal > 0),
  description TEXT NOT NULL,
  PRIMARY KEY (app_id, ordinal)
) STRICT;

CREATE TABLE system (
  entity_id        INTEGER PRIMARY KEY,
  entity_type      TEXT NOT NULL DEFAULT 'system' CHECK (entity_type = 'system'),
  is_per_character INTEGER CHECK (is_per_character IN (0, 1)),  -- Criminal Profile: yes
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- trained_by in the intake becomes `trains` relations from activities.
CREATE TABLE stat (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'stat' CHECK (entity_type = 'stat'),
  governs     TEXT,                      -- 'health', 'stamina', 'Focus duration'
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- Ordered levels of a system or stat (Family Savings tiers, Strength 1-4).
CREATE TABLE entity_level (
  entity_id       INTEGER NOT NULL,
  entity_type     TEXT NOT NULL CHECK (entity_type IN ('system', 'stat')),
  ordinal         INTEGER NOT NULL CHECK (ordinal >= 0),
  name            TEXT,
  threshold_text  TEXT,                  -- as stated: '$5,000 saved'
  threshold_value REAL,                  -- machine-sortable when numeric
  effect          TEXT,
  PRIMARY KEY (entity_id, ordinal),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE activity (
  entity_id     INTEGER PRIMARY KEY,
  entity_type   TEXT NOT NULL DEFAULT 'activity' CHECK (entity_type = 'activity'),
  kind          TEXT REFERENCES activity_kind (code),
  is_repeatable INTEGER CHECK (is_repeatable IN (0, 1)),
  is_duo        INTEGER CHECK (is_duo IN (0, 1)),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE activity_reward (
  activity_id INTEGER NOT NULL REFERENCES activity (entity_id) ON DELETE CASCADE,
  ordinal     INTEGER NOT NULL CHECK (ordinal > 0),
  reward      TEXT NOT NULL,
  PRIMARY KEY (activity_id, ordinal)
) STRICT;

CREATE TABLE setting (
  entity_id     INTEGER PRIMARY KEY,
  entity_type   TEXT NOT NULL DEFAULT 'setting' CHECK (entity_type = 'setting'),
  menu_path     TEXT,                    -- 'Settings > Gameplay > Movement Speed'
  default_value TEXT,
  value_range   TEXT,                    -- for sliders: '0-14' (no setting_option rows)
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- Enumerated options, when the setting has them (sliders have none).
CREATE TABLE setting_option (
  setting_id INTEGER NOT NULL REFERENCES setting (entity_id) ON DELETE CASCADE,
  ordinal    INTEGER NOT NULL CHECK (ordinal > 0),
  value      TEXT NOT NULL,
  PRIMARY KEY (setting_id, ordinal),
  UNIQUE (setting_id, value)
) STRICT;

-- One recommendation per audience. claim_id is the evidence: a
-- recommendation without a sourced claim is flagged by warn_ view.
CREATE TABLE setting_recommendation (
  setting_id INTEGER NOT NULL REFERENCES setting (entity_id) ON DELETE CASCADE,
  audience   TEXT NOT NULL REFERENCES audience (code),
  value      TEXT NOT NULL,
  why        TEXT,
  claim_id   INTEGER REFERENCES claim (claim_id),
  PRIMARY KEY (setting_id, audience)
) STRICT;

-- A control is the action (entity.name: 'Exit vehicle, engine running');
-- the button per platform is a binding.
CREATE TABLE control (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'control' CHECK (entity_type = 'control'),
  context     TEXT REFERENCES control_context (code),
  action      TEXT,                      -- platform-neutral action; v1 data has one control per platform, paired by this
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- platform NULL: the same input on both consoles (D-pad, sticks).
CREATE TABLE control_binding (
  control_binding_id INTEGER PRIMARY KEY,
  control_id         INTEGER NOT NULL REFERENCES control (entity_id) ON DELETE CASCADE,
  platform           TEXT REFERENCES platform (code),
  input              TEXT NOT NULL,      -- 'double-tap Triangle'
  note               TEXT
) STRICT;

CREATE UNIQUE INDEX control_binding_unique ON control_binding (control_id, COALESCE(platform, '*'));

CREATE TABLE collectible_set (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'collectible-set' CHECK (entity_type = 'collectible-set'),
  total_count INTEGER CHECK (total_count IS NULL OR total_count > 0),
  reward      TEXT,
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE collectible (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'collectible' CHECK (entity_type = 'collectible'),
  set_id      INTEGER REFERENCES collectible_set (entity_id),
  set_ordinal INTEGER CHECK (set_ordinal IS NULL OR set_ordinal > 0),
  where_text  TEXT,                      -- intake attr `where`
  location_id INTEGER REFERENCES location (entity_id),
  UNIQUE (set_id, set_ordinal),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE trophy (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'trophy' CHECK (entity_type = 'trophy'),
  grade       TEXT REFERENCES trophy_grade (code),
  gamerscore  INTEGER CHECK (gamerscore IS NULL OR gamerscore >= 0),
  is_hidden   INTEGER CHECK (is_hidden IN (0, 1)),
  requirement TEXT,
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE item (
  entity_id     INTEGER PRIMARY KEY,
  entity_type   TEXT NOT NULL DEFAULT 'item' CHECK (entity_type = 'item'),
  category      TEXT REFERENCES item_category (code),
  effect        TEXT,
  price_dollars INTEGER CHECK (price_dollars IS NULL OR price_dollars >= 0),  -- in-game $, whole dollars
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE cheat (
  entity_id          INTEGER PRIMARY KEY,
  entity_type        TEXT NOT NULL DEFAULT 'cheat' CHECK (entity_type = 'cheat'),
  effect             TEXT,
  unlock_requirement TEXT,
  is_trophy_blocking INTEGER CHECK (is_trophy_blocking IN (0, 1)),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- platform NULL: the same input everywhere (a phone number).
CREATE TABLE cheat_input (
  cheat_input_id INTEGER PRIMARY KEY,
  cheat_id       INTEGER NOT NULL REFERENCES cheat (entity_id) ON DELETE CASCADE,
  platform       TEXT REFERENCES platform (code),
  input          TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX cheat_input_unique ON cheat_input (cheat_id, COALESCE(platform, '*'));

-- A patch is an entity (claims are about it); the version numbers it
-- produced per platform are game_version rows pointing back at it.
CREATE TABLE patch (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'patch' CHECK (entity_type = 'patch'),
  released_on TEXT CHECK (released_on IS NULL OR date(released_on) IS released_on),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

CREATE TABLE patch_highlight (
  patch_id INTEGER NOT NULL REFERENCES patch (entity_id) ON DELETE CASCADE,
  ordinal  INTEGER NOT NULL CHECK (ordinal > 0),
  text     TEXT NOT NULL,
  PRIMARY KEY (patch_id, ordinal)
) STRICT;

CREATE TABLE media (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'media' CHECK (entity_type = 'media'),
  kind        TEXT REFERENCES media_kind (code),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- Official and community resources (sites, maps, creators, tools).
CREATE TABLE resource (
  entity_id   INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'resource' CHECK (entity_type = 'resource'),
  kind        TEXT REFERENCES resource_kind (code),
  url         TEXT CHECK (url IS NULL OR (url GLOB 'http*://*' AND url NOT GLOB '*[ ]*')),
  FOREIGN KEY (entity_id, entity_type) REFERENCES entity (entity_id, entity_type) ON DELETE CASCADE
) STRICT;

-- faction and term have no subtype table: faction territory is an
-- operates-in relation (or an entity_fact while it is free text), a
-- term's definition is entity.summary.


-- =====================================================================
-- 6. ENTITY GRAPH, MISSABILITY, ESCAPE HATCH
-- =====================================================================

-- Directed edges. Allowed type pairs live in relation_rule and are
-- enforced by the two triggers below. claim_id optionally names the
-- claim that evidences the edge.
CREATE TABLE entity_relation (
  from_entity_id INTEGER NOT NULL REFERENCES entity (entity_id) ON DELETE CASCADE,
  relation_type  TEXT NOT NULL REFERENCES relation_type (code),
  to_entity_id   INTEGER NOT NULL REFERENCES entity (entity_id) ON DELETE CASCADE,
  claim_id       INTEGER REFERENCES claim (claim_id),
  note           TEXT,
  PRIMARY KEY (from_entity_id, relation_type, to_entity_id),
  CHECK (from_entity_id <> to_entity_id)
) STRICT;

CREATE TRIGGER entity_relation_rule_insert
BEFORE INSERT ON entity_relation
WHEN NOT EXISTS (
  SELECT 1 FROM relation_rule AS rr
  WHERE rr.relation_type = NEW.relation_type
    AND (rr.from_type IS NULL OR rr.from_type = (SELECT entity_type FROM entity WHERE entity_id = NEW.from_entity_id))
    AND (rr.to_type   IS NULL OR rr.to_type   = (SELECT entity_type FROM entity WHERE entity_id = NEW.to_entity_id)))
BEGIN
  SELECT RAISE(ABORT, 'entity_relation: relation_rule does not allow this type pair');
END;

CREATE TRIGGER entity_relation_rule_update
BEFORE UPDATE ON entity_relation
WHEN NOT EXISTS (
  SELECT 1 FROM relation_rule AS rr
  WHERE rr.relation_type = NEW.relation_type
    AND (rr.from_type IS NULL OR rr.from_type = (SELECT entity_type FROM entity WHERE entity_id = NEW.from_entity_id))
    AND (rr.to_type   IS NULL OR rr.to_type   = (SELECT entity_type FROM entity WHERE entity_id = NEW.to_entity_id)))
BEGIN
  SELECT RAISE(ABORT, 'entity_relation: relation_rule does not allow this type pair');
END;

-- One row per thing that can be missed (mission, collectible, trophy,
-- weapon, conversation...). The cutoff itself is a cutoff-before
-- relation, so a thing can have more than one.
-- cutoff_window (schema 9) says when, at that mission, it is had:
-- 'before' (the default) it must be done before the mission starts;
-- 'during' it is had only inside the mission, and is gone once the mission
-- is over; 'risk' (schema 10) it is neither done before the mission nor had
-- inside it, but can be lost by what happens inside it. 'during' and 'risk'
-- need exactly one cutoff, a mission (the build checks).
CREATE TABLE missable (
  entity_id   INTEGER PRIMARY KEY REFERENCES entity (entity_id) ON DELETE CASCADE,
  recovery    TEXT NOT NULL DEFAULT 'unknown' REFERENCES miss_recovery (code),
  recover_how TEXT,                      -- 'Reload a manual save from before Tourist Trap'
  stakes      TEXT NOT NULL DEFAULT 'unknown' REFERENCES miss_stakes (code),
  replaceable_by TEXT,                   -- where an equivalent can be had
  claim_id    INTEGER REFERENCES claim (claim_id),
  note        TEXT,
  cutoff_window TEXT NOT NULL DEFAULT 'before' CHECK (cutoff_window IN ('before', 'during', 'risk'))
) STRICT;

-- Escape hatch for long-tail facts that do not yet earn a column:
-- one value per (entity, registered attribute). Disciplined by
-- fact_attribute (declared type, allowed entity type) and promoted to a
-- real column once it is filtered, sorted or used on many entities.
CREATE TABLE entity_fact (
  entity_id    INTEGER NOT NULL REFERENCES entity (entity_id) ON DELETE CASCADE,
  attribute    TEXT NOT NULL REFERENCES fact_attribute (code),
  value_text   TEXT,
  value_number REAL,
  claim_id     INTEGER REFERENCES claim (claim_id),
  PRIMARY KEY (entity_id, attribute),
  CHECK ((value_text IS NULL) <> (value_number IS NULL))
) STRICT;


-- =====================================================================
-- 7. GAME VERSIONS
-- =====================================================================

-- A version number as a platform reports it. sequence orders versions
-- across platforms (launch = 1). platform NULL: same number everywhere.
CREATE TABLE game_version (
  version_id  INTEGER PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9.:-]*' AND key <> ''),
  label       TEXT NOT NULL,                  -- '1.02'
  platform    TEXT REFERENCES platform (code),
  released_on TEXT CHECK (released_on IS NULL OR date(released_on) IS released_on),
  sequence    INTEGER NOT NULL CHECK (sequence > 0),
  patch_id    INTEGER REFERENCES patch (entity_id)
) STRICT;

CREATE UNIQUE INDEX game_version_label ON game_version (label, COALESCE(platform, '*'));


-- =====================================================================
-- 8. CLAIMS
-- =====================================================================

-- A group of claims that contradict each other. settle_by says what
-- evidence would end it; resolution is filled when it ends.
CREATE TABLE dispute (
  dispute_id        INTEGER PRIMARY KEY,
  key               TEXT NOT NULL UNIQUE CHECK (key GLOB 'dispute.?*' AND key NOT GLOB '*[^a-z0-9.-]*'),
  question          TEXT,               -- 'Does clothing survive the chapter 2 reset?'
  settle_by         TEXT,               -- 'A tier 1 source, or a recorded test on 1.02'
  opened_on         TEXT CHECK (opened_on IS NULL OR date(opened_on) IS opened_on),
  resolved_on       TEXT CHECK (resolved_on IS NULL OR date(resolved_on) IS resolved_on),
  resolution        TEXT,
  resolved_run_id   INTEGER REFERENCES research_run (run_id),
  CHECK ((resolved_on IS NULL) = (resolution IS NULL)),
  CHECK (resolved_on IS NULL OR opened_on IS NULL OR resolved_on >= opened_on)
) STRICT;

CREATE TABLE claim (
  claim_id            INTEGER PRIMARY KEY,
  key                 TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9.-]*'),
  domain              TEXT NOT NULL REFERENCES domain (code),
  text                TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 240),
  detail              TEXT,
  kind                TEXT NOT NULL REFERENCES claim_kind (code),
  status              TEXT NOT NULL REFERENCES claim_status (code),  -- current; history in claim_check
  spoiler             INTEGER NOT NULL REFERENCES spoiler_grade (code),
  chapter_from        INTEGER REFERENCES chapter (number),
  chapter_to          INTEGER REFERENCES chapter (number),
  platform            TEXT REFERENCES platform (code),               -- NULL: both
  impact              INTEGER NOT NULL REFERENCES impact_level (code),
  first_seen_on       TEXT CHECK (first_seen_on IS NULL OR date(first_seen_on) IS first_seen_on),
  observed_version_id INTEGER REFERENCES game_version (version_id),
  dispute_id          INTEGER REFERENCES dispute (dispute_id),
  origin_run_id       INTEGER NOT NULL REFERENCES research_run (run_id),
  -- An instruction a player can follow without the reason, which may be
  -- graded lower than the claim ('Bank your cash before the next story
  -- mission' is 0 where the reason is 2).
  action                  TEXT,
  action_spoiler          INTEGER REFERENCES spoiler_grade (code),
  -- When the note applies to the closing mission it acts at (schema 11, the
  -- earliest closing mission it links): 'before' a step taken before it
  -- starts; 'during' a tactic used inside it; 'after' what follows it;
  -- 'about' something to know that is neither. NULL with an action reads
  -- 'before'; see chk_claim_window_unplaced.
  mission_window          TEXT CHECK (mission_window IS NULL OR mission_window IN ('before', 'during', 'after', 'about')),
  -- The point after which the claim stops being a spoiler. NULL: see
  -- v_claim_spoils_until for the default.
  spoils_until_chapter    INTEGER REFERENCES chapter (number),
  spoils_until_mission_id INTEGER REFERENCES mission (entity_id),
  CHECK (substr(key, 1, length(domain) + 1) = domain || '.' AND length(key) > length(domain) + 1),
  CHECK (chapter_from IS NULL OR chapter_to IS NULL OR chapter_from <= chapter_to),
  CHECK (status <> 'disputed' OR dispute_id IS NOT NULL),
  CHECK (action_spoiler IS NULL OR (action IS NOT NULL AND action_spoiler <= spoiler))
) STRICT;

CREATE TABLE claim_source (
  claim_id  INTEGER NOT NULL REFERENCES claim (claim_id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES source (source_id),
  stance    TEXT NOT NULL REFERENCES stance (code),
  access    TEXT NOT NULL REFERENCES access_mode (code),
  basis     TEXT REFERENCES evidence_basis (code),  -- how the source knows; NULL: not recorded
  note      TEXT,                                   -- may hold a quote under 15 words
  run_id    INTEGER NOT NULL REFERENCES research_run (run_id),  -- run that made the link
  PRIMARY KEY (claim_id, source_id)
) STRICT;

-- ordinal keeps intake order; ordinal 1 is the claim's primary subject.
CREATE TABLE claim_entity (
  claim_id  INTEGER NOT NULL REFERENCES claim (claim_id) ON DELETE CASCADE,
  entity_id INTEGER NOT NULL REFERENCES entity (entity_id),
  ordinal   INTEGER NOT NULL CHECK (ordinal > 0),
  PRIMARY KEY (claim_id, entity_id),
  UNIQUE (claim_id, ordinal)
) STRICT;

-- Tags are an open folksonomy: the build creates a row per tag used.
CREATE TABLE tag (
  tag_id INTEGER PRIMARY KEY,
  key    TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9-]*' AND key <> ''),
  label  TEXT NOT NULL
) STRICT;

CREATE TABLE claim_tag (
  claim_id INTEGER NOT NULL REFERENCES claim (claim_id) ON DELETE CASCADE,
  tag_id   INTEGER NOT NULL REFERENCES tag (tag_id),
  PRIMARY KEY (claim_id, tag_id)
) STRICT;

-- How a reader might ask for this note, in a reader's own words: a search
-- field, never shown on a page. An ask says no more than the note's text
-- does at the note's grade, and never states a story outcome.
CREATE TABLE claim_ask (
  claim_id INTEGER NOT NULL REFERENCES claim (claim_id) ON DELETE CASCADE,
  ordinal  INTEGER NOT NULL CHECK (ordinal > 0),
  text     TEXT NOT NULL CHECK (length(text) BETWEEN 4 AND 120),
  PRIMARY KEY (claim_id, ordinal)
) STRICT;

CREATE TABLE claim_audience (
  claim_id INTEGER NOT NULL REFERENCES claim (claim_id) ON DELETE CASCADE,
  audience TEXT NOT NULL REFERENCES audience (code),
  PRIMARY KEY (claim_id, audience)
) STRICT;

-- The history of what we believed. One row per claim per run that
-- looked at it. status is the status as of this check; the latest row
-- must equal claim.status (chk_status_vs_latest_check).
CREATE TABLE claim_check (
  claim_id   INTEGER NOT NULL REFERENCES claim (claim_id) ON DELETE CASCADE,
  run_id     INTEGER NOT NULL REFERENCES research_run (run_id),
  checked_on TEXT NOT NULL CHECK (date(checked_on) IS checked_on),
  outcome    TEXT NOT NULL REFERENCES check_outcome (code),
  status     TEXT NOT NULL REFERENCES claim_status (code),
  version_id INTEGER REFERENCES game_version (version_id),  -- version checked against, if known
  note       TEXT,
  PRIMARY KEY (claim_id, run_id)
) STRICT;

-- Which patch did what to which claim.
CREATE TABLE claim_patch_effect (
  claim_id INTEGER NOT NULL REFERENCES claim (claim_id) ON DELETE CASCADE,
  patch_id INTEGER NOT NULL REFERENCES patch (entity_id),
  effect   TEXT NOT NULL REFERENCES patch_effect_kind (code),
  run_id   INTEGER NOT NULL REFERENCES research_run (run_id),
  note     TEXT,
  PRIMARY KEY (claim_id, patch_id)
) STRICT;

CREATE TABLE claim_relation (
  from_claim_id INTEGER NOT NULL REFERENCES claim (claim_id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL REFERENCES claim_relation_type (code),
  to_claim_id   INTEGER NOT NULL REFERENCES claim (claim_id) ON DELETE CASCADE,
  note          TEXT,
  PRIMARY KEY (from_claim_id, relation_type, to_claim_id),
  CHECK (from_claim_id <> to_claim_id)
) STRICT;

CREATE TABLE dispute_redirect (
  old_key    TEXT PRIMARY KEY CHECK (old_key GLOB 'dispute.?*' AND old_key NOT GLOB '*[^a-z0-9.-]*'),
  dispute_id INTEGER NOT NULL REFERENCES dispute (dispute_id),
  retired_on TEXT NOT NULL CHECK (date(retired_on) IS retired_on),
  reason     TEXT
) STRICT;

CREATE TABLE claim_redirect (
  old_key    TEXT PRIMARY KEY CHECK (old_key NOT GLOB '*[^a-z0-9.-]*'),
  claim_id   INTEGER NOT NULL REFERENCES claim (claim_id),
  retired_on TEXT NOT NULL CHECK (date(retired_on) IS retired_on),
  reason     TEXT
) STRICT;


-- =====================================================================
-- 9. CURATED GUIDES AND CHECKLISTS
-- =====================================================================

CREATE TABLE guide (
  guide_id     INTEGER PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9-]*' AND key <> ''),
  title        TEXT NOT NULL,
  summary      TEXT,
  spoiler      INTEGER NOT NULL REFERENCES spoiler_grade (code),   -- ceiling for its blocks
  chapter_from INTEGER REFERENCES chapter (number),
  chapter_to   INTEGER REFERENCES chapter (number),
  state        TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published')),
  updated_on   TEXT NOT NULL CHECK (date(updated_on) IS updated_on),
  CHECK (chapter_from IS NULL OR chapter_to IS NULL OR chapter_from <= chapter_to)
) STRICT;

-- Who a checklist is for, in the claims' and guides' vocabulary. Every
-- checklist has at least one (the build fails one without). A finished
-- reader's Today offers the completionist lists the 100% list does not
-- count and that close at no chapter (checklist audiences, round seven).
CREATE TABLE checklist_audience (
  checklist_id INTEGER NOT NULL REFERENCES checklist (checklist_id) ON DELETE CASCADE,
  audience     TEXT NOT NULL REFERENCES audience (code),
  PRIMARY KEY (checklist_id, audience)
) STRICT;

CREATE TABLE guide_audience (
  guide_id INTEGER NOT NULL REFERENCES guide (guide_id) ON DELETE CASCADE,
  audience TEXT NOT NULL REFERENCES audience (code),
  PRIMARY KEY (guide_id, audience)
) STRICT;

CREATE TABLE guide_section (
  section_id INTEGER PRIMARY KEY,
  guide_id   INTEGER NOT NULL REFERENCES guide (guide_id) ON DELETE CASCADE,
  key        TEXT NOT NULL CHECK (key NOT GLOB '*[^a-z0-9-]*' AND key <> ''),  -- anchor
  ordinal    INTEGER NOT NULL CHECK (ordinal > 0),
  heading    TEXT NOT NULL,
  UNIQUE (guide_id, key),
  UNIQUE (guide_id, ordinal)
) STRICT;

-- Exclusive arc: a block is prose, or points at exactly one claim,
-- entity or checklist (with optional editor prose as a gloss).
CREATE TABLE guide_block (
  block_id     INTEGER PRIMARY KEY,
  section_id   INTEGER NOT NULL REFERENCES guide_section (section_id) ON DELETE CASCADE,
  ordinal      INTEGER NOT NULL CHECK (ordinal > 0),
  block_kind   TEXT NOT NULL CHECK (block_kind IN ('prose', 'claim', 'entity', 'checklist')),
  prose        TEXT,
  claim_id     INTEGER REFERENCES claim (claim_id),
  entity_id    INTEGER REFERENCES entity (entity_id),
  checklist_id INTEGER REFERENCES checklist (checklist_id),
  UNIQUE (section_id, ordinal),
  CHECK (
       (block_kind = 'prose'     AND prose IS NOT NULL AND claim_id IS NULL AND entity_id IS NULL AND checklist_id IS NULL)
    OR (block_kind = 'claim'     AND claim_id IS NOT NULL AND entity_id IS NULL AND checklist_id IS NULL)
    OR (block_kind = 'entity'    AND entity_id IS NOT NULL AND claim_id IS NULL AND checklist_id IS NULL)
    OR (block_kind = 'checklist' AND checklist_id IS NOT NULL AND claim_id IS NULL AND entity_id IS NULL))
) STRICT;

CREATE TABLE checklist (
  checklist_id INTEGER PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE CHECK (key NOT GLOB '*[^a-z0-9-]*' AND key <> ''),
  title        TEXT NOT NULL,
  summary      TEXT,
  spoiler      INTEGER NOT NULL REFERENCES spoiler_grade (code),
  chapter_from INTEGER REFERENCES chapter (number),
  chapter_to   INTEGER REFERENCES chapter (number),
  state        TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published')),
  updated_on   TEXT NOT NULL CHECK (date(updated_on) IS updated_on),
  -- The row of another checklist that counts this one, as its public
  -- '<checklist>/<item>' key (the 100% list's challenges row counts the
  -- challenges list). Track orders its lists by it; the build checks it.
  counted_by   TEXT CHECK (counted_by IS NULL OR counted_by GLOB '?*/?*'),
  CHECK (chapter_from IS NULL OR chapter_to IS NULL OR chapter_from <= chapter_to)
) STRICT;

-- An item points at an entity (preferred: progress is then shared
-- across checklists), or a claim, or is a bare label. cutoff and
-- is_missable here only override or supply what the entity lacks;
-- v_checklist_item resolves the effective values.
CREATE TABLE checklist_item (
  item_id           INTEGER PRIMARY KEY,
  checklist_id      INTEGER NOT NULL REFERENCES checklist (checklist_id) ON DELETE CASCADE,
  key               TEXT NOT NULL CHECK (key NOT GLOB '*[^a-z0-9-]*' AND key <> ''),  -- permanent
  ordinal           INTEGER NOT NULL CHECK (ordinal > 0),
  label             TEXT,
  entity_id         INTEGER REFERENCES entity (entity_id),
  claim_id          INTEGER REFERENCES claim (claim_id),
  cutoff_mission_id INTEGER REFERENCES mission (entity_id),
  is_missable       INTEGER CHECK (is_missable IN (0, 1)),
  chapter_number    INTEGER REFERENCES chapter (number),
  spoiler           INTEGER REFERENCES spoiler_grade (code),
  platform          TEXT REFERENCES platform (code),
  note              TEXT,
  group_label       TEXT,                 -- optional heading the item sits under
  UNIQUE (checklist_id, key),
  UNIQUE (checklist_id, ordinal),
  CHECK (entity_id IS NOT NULL OR claim_id IS NOT NULL OR label IS NOT NULL)
) STRICT;


-- =====================================================================
-- 9b. SEARCH VOCABULARY
-- The words readers use that the game does not. Authored in
-- data/vocab.json under "search"; the client reads these tables and
-- keeps a built-in copy only as a fallback for an older export. One
-- word per row, so a researcher can add a reader's word without code.
-- =====================================================================

-- A single word and one word it should also match ('cop' -> 'police').
CREATE TABLE search_synonym (
  term       TEXT NOT NULL CHECK (term <> '' AND term NOT LIKE '% %'),
  expands_to TEXT NOT NULL CHECK (expands_to <> '' AND expands_to NOT LIKE '% %'),
  PRIMARY KEY (term, expands_to),
  CHECK (term <> expands_to)
) STRICT;

-- Several words read as one idea ('bowling alley' -> 'bowling').
CREATE TABLE search_phrase (
  phrase     TEXT NOT NULL CHECK (phrase LIKE '% %'),
  expands_to TEXT NOT NULL CHECK (expands_to <> '' AND expands_to NOT LIKE '% %'),
  PRIMARY KEY (phrase, expands_to)
) STRICT;

-- Rewrites applied to the normalised query before anything else, in
-- order. pattern is a regular expression matched as whole words.
CREATE TABLE search_rewrite (
  ordinal     INTEGER PRIMARY KEY CHECK (ordinal > 0),
  pattern     TEXT NOT NULL UNIQUE CHECK (pattern <> ''),
  replacement TEXT NOT NULL
) STRICT;

-- Words that carry little: stop (dropped), weak (rank, but a result need
-- not have them), filler ('fastest way to...' is about what follows).
CREATE TABLE search_word (
  word TEXT NOT NULL CHECK (word <> '' AND word NOT LIKE '% %'),
  role TEXT NOT NULL CHECK (role IN ('stop', 'weak', 'filler')),
  PRIMARY KEY (word, role)
) STRICT;

-- A word that names a group ('gym', 'robbery'): search answers with the
-- group, never by putting the word on one member as an alias.
-- entity_type is an entity type, or 'checklist' or 'guide' for those
-- pages (the build checks it). kind narrows the group: an entry's kind,
-- or one of a place's listed services; for a checklist, a key prefix.
CREATE TABLE search_group (
  term        TEXT PRIMARY KEY CHECK (term <> ''),
  label       TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  kind        TEXT
) STRICT;


-- A phrase that holds a person's or a group's one-word name and means
-- something else: a card, a shop, a title (D-069). The redactor leaves it
-- alone, as it does an open name that holds a held one. Editor-owned, in
-- data/vocab.json "not_this_person". One goes in only when a source shows
-- it is not the person; source_id is that source.
CREATE TABLE not_person_phrase (
  phrase    TEXT PRIMARY KEY CHECK (phrase LIKE '% %'),
  entity_id INTEGER NOT NULL REFERENCES entity (entity_id),
  source_id INTEGER NOT NULL REFERENCES source (source_id),
  why       TEXT NOT NULL CHECK (why <> '')
) STRICT;

-- A source whose Author field is a held one-word name, reviewed as the
-- writer's byline (D-069). Read from tools/other-name-uses.json, rows with
-- "field": "source.author"; the redactor prints the name in that field of
-- that source only, and only when the field is exactly it.
CREATE TABLE author_byline (
  source_id INTEGER PRIMARY KEY REFERENCES source (source_id),
  author    TEXT NOT NULL CHECK (author <> ''),
  why       TEXT NOT NULL CHECK (why <> '')
) STRICT;


-- =====================================================================
-- 10. INDEXES
-- Primary keys and UNIQUE constraints already index their leading
-- columns. These cover reverse lookups and the filters the app uses.
-- =====================================================================

CREATE INDEX source_publisher        ON source (publisher_id);
CREATE INDEX source_tier_idx         ON source (tier);
CREATE INDEX source_retrieval_run    ON source_retrieval (run_id);
CREATE INDEX entity_type_idx         ON entity (entity_type, name);
CREATE INDEX entity_chapter          ON entity (chapter_number);
CREATE INDEX entity_alias_lookup     ON entity_alias (alias COLLATE NOCASE);
CREATE INDEX entity_relation_reverse ON entity_relation (to_entity_id, relation_type);
CREATE INDEX entity_source_reverse   ON entity_source (source_id);
CREATE INDEX location_region         ON location (region_id);
CREATE INDEX location_valuable_item  ON location_valuable (item_entity_id);
CREATE INDEX location_valuable_claim ON location_valuable (claim_id);
CREATE INDEX collectible_set_idx     ON collectible (set_id);
CREATE INDEX game_version_patch      ON game_version (patch_id);
CREATE INDEX claim_status_idx        ON claim (status);
CREATE INDEX claim_kind_idx          ON claim (kind);
CREATE INDEX claim_domain_idx        ON claim (domain);
CREATE INDEX claim_dispute_idx       ON claim (dispute_id);
CREATE INDEX claim_window_idx        ON claim (chapter_from, chapter_to);
CREATE INDEX claim_source_reverse    ON claim_source (source_id);
CREATE INDEX claim_entity_reverse    ON claim_entity (entity_id);
CREATE INDEX claim_tag_reverse       ON claim_tag (tag_id);
CREATE INDEX claim_audience_reverse  ON claim_audience (audience);
CREATE INDEX claim_check_latest      ON claim_check (claim_id, checked_on DESC, run_id DESC);
CREATE INDEX claim_check_run         ON claim_check (run_id);
CREATE INDEX claim_patch_reverse     ON claim_patch_effect (patch_id);
CREATE INDEX guide_block_claim       ON guide_block (claim_id);
CREATE INDEX checklist_item_entity   ON checklist_item (entity_id);


-- =====================================================================
-- 11. VIEWS: front-end and export shapes
-- The exporter serialises some of these as derived tables (see the
-- rationale, "Export shape"); in sql.js they are simply available.
-- =====================================================================

-- One row per claim-source link with the key that decides independence:
-- a tier 3 forum thread or video is a person, independent per (original)
-- source; everything else, a tier 3 wiki, guide or news page included, is
-- independent per (original) publisher: one publisher is one witness, so
-- two pages of one wiki count once. Copies count as their original.
CREATE VIEW v_claim_support AS
SELECT cs.claim_id,
       cs.source_id,
       cs.stance,
       cs.access,
       am.counts_as_evidence,
       s.tier,
       s.published_on,
       -- D-053: a tier 3 page is first-hand when its link records a
       -- first-hand basis, or, with no basis recorded, when it is not a
       -- wiki (a post or a video is a person reporting their own play).
       CASE WHEN cs.basis IN ('observed', 'tested', 'testimony')
              OR (cs.basis IS NULL AND s.kind <> 'wiki') THEN 1 ELSE 0 END AS first_hand,
       CASE WHEN s.tier = 3 AND COALESCE(o.kind, s.kind) IN ('forum-thread', 'video')
            THEN 'source:'    || COALESCE(o.source_id, s.source_id)
            ELSE 'publisher:' || COALESCE(o.publisher_id, s.publisher_id)
       END AS independence_key
FROM claim_source AS cs
JOIN source       AS s  ON s.source_id = cs.source_id
JOIN access_mode  AS am ON am.code = cs.access
LEFT JOIN source  AS o  ON o.source_id = s.copy_of_source_id;

-- Evidence summary and the evidence grade the contract's rules allow.
-- Only read access counts above lead, except D-009: a supporting tier 3
-- source with relay access lifts a claim to anecdotal at most, however
-- many agree. Independence: by publisher for tiers 1, 2 and 4, by
-- original source for tier 3; copies count as their original. The
-- "tier 2 plus first-hand tier 3" route counts only first-hand tier 3
-- pages (D-053): a wiki line is not first-hand by itself.
CREATE VIEW v_claim_evidence AS
WITH counted AS (
  SELECT c.claim_id,
         COUNT(v.source_id)                                             AS source_count,
         COUNT(CASE WHEN v.stance = 'supports'    THEN 1 END)           AS support_count,
         COUNT(CASE WHEN v.stance = 'contradicts' THEN 1 END)           AS contradict_count,
         COUNT(CASE WHEN v.stance = 'mentions'    THEN 1 END)           AS mention_count,
         MIN(CASE WHEN v.stance = 'supports' THEN v.tier END)           AS best_tier,
         MIN(CASE WHEN v.stance = 'supports' AND v.counts_as_evidence = 1 THEN v.tier END) AS best_read_tier,
         COUNT(DISTINCT CASE WHEN v.stance = 'supports' AND v.counts_as_evidence = 1 AND v.tier = 1 THEN v.independence_key END) AS indep_t1,
         COUNT(DISTINCT CASE WHEN v.stance = 'supports' AND v.counts_as_evidence = 1 AND v.tier = 2 THEN v.independence_key END) AS indep_t2,
         COUNT(DISTINCT CASE WHEN v.stance = 'supports' AND v.counts_as_evidence = 1 AND v.tier = 3 THEN v.independence_key END) AS indep_t3,
         COUNT(DISTINCT CASE WHEN v.stance = 'supports' AND v.counts_as_evidence = 1 AND v.tier = 3 AND v.first_hand = 1 THEN v.independence_key END) AS indep_t3_first_hand,
         COUNT(DISTINCT CASE WHEN v.stance = 'supports' AND v.counts_as_evidence = 1 AND v.tier = 4 THEN v.independence_key END) AS indep_t4,
         -- D-009: a tier 3 thread relayed to us (Reddit via ChatGPT)
         COUNT(CASE WHEN v.stance = 'supports' AND v.access = 'relay' AND v.tier = 3 THEN 1 END) AS relay_t3,
         COUNT(CASE WHEN v.stance = 'supports' AND v.access = 'read'    THEN 1 END) AS support_read,
         COUNT(CASE WHEN v.stance = 'supports' AND v.access = 'snippet' THEN 1 END) AS support_snippet,
         COUNT(CASE WHEN v.stance = 'supports' AND v.access = 'relay'   THEN 1 END) AS support_relay,
         MIN(CASE WHEN v.stance = 'supports' THEN v.published_on END)   AS earliest_support_on,
         MIN(v.published_on)                                            AS earliest_published_on,
         MAX(v.published_on)                                            AS latest_published_on
  FROM claim AS c
  LEFT JOIN v_claim_support AS v ON v.claim_id = c.claim_id
  GROUP BY c.claim_id
)
SELECT counted.*,
       CASE
         WHEN indep_t1 >= 1 OR indep_t2 >= 2 OR (indep_t2 >= 1 AND indep_t3_first_hand >= 1) THEN 'confirmed'
         WHEN indep_t2 >= 1 OR indep_t3 >= 2                                     THEN 'reported'
         WHEN indep_t3 >= 1 OR indep_t4 >= 1 OR relay_t3 >= 1                    THEN 'anecdotal'
         WHEN support_count >= 1 OR mention_count >= 1                           THEN 'lead'
       END AS evidence_grade,
       (support_count > 0 AND support_relay = support_count) AS is_relay_only
FROM counted;

-- When a claim stops being a spoiler: the explicit point, else the end
-- of chapter_to, else chapter_from. NULL chapter: spoils indefinitely
-- (or, at grade 0, never).
CREATE VIEW v_claim_spoils_until AS
SELECT c.claim_id,
       COALESCE(c.spoils_until_chapter,
                CASE WHEN c.spoils_until_mission_id IS NULL THEN COALESCE(c.chapter_to, c.chapter_from) END,
                me.chapter_number)            AS spoils_until_chapter,
       c.spoils_until_mission_id,
       (c.spoils_until_chapter IS NULL AND c.spoils_until_mission_id IS NULL) AS is_default
FROM claim AS c
LEFT JOIN entity AS me ON me.entity_id = c.spoils_until_mission_id;

CREATE VIEW v_claim_last_check AS
SELECT cc.claim_id,
       cc.checked_on AS last_checked_on,
       cc.outcome    AS last_outcome,
       cc.status     AS last_status,
       cc.version_id AS last_version_id,
       cc.run_id     AS last_run_id,
       (SELECT COUNT(*) FROM claim_check AS x WHERE x.claim_id = cc.claim_id)        AS check_count,
       (SELECT MIN(x.checked_on) FROM claim_check AS x WHERE x.claim_id = cc.claim_id) AS first_checked_on
FROM claim_check AS cc
WHERE cc.run_id = (SELECT x.run_id FROM claim_check AS x
                   WHERE x.claim_id = cc.claim_id
                   -- on one day, the first record of a claim comes before any re-check of it
                   ORDER BY x.checked_on DESC, (x.outcome = 'initial'), x.run_id DESC LIMIT 1);

-- The claim card: everything a list row or detail sheet needs.
CREATE VIEW v_claim_card AS
SELECT c.claim_id,
       c.key,
       c.domain,
       c.text,
       c.detail,
       c.kind,
       ck.label             AS kind_label,
       c.status,
       cs.label             AS status_label,
       cs.sort_order        AS status_order,
       ev.evidence_grade,
       c.spoiler,
       c.chapter_from,
       c.chapter_to,
       c.platform,
       c.impact,
       c.first_seen_on,
       c.action,
       c.action_spoiler,
       su.spoils_until_chapter,
       su.spoils_until_mission_id,
       ev.is_relay_only,
       lc.last_checked_on,
       lc.last_outcome,
       lc.check_count,
       gv.label             AS observed_version,
       ev.source_count,
       ev.support_count,
       ev.contradict_count,
       ev.best_tier,
       ev.best_read_tier,
       (SELECT MAX(sr.retrieved_on) FROM claim_source AS x
          JOIN source_retrieval AS sr ON sr.source_id = x.source_id
         WHERE x.claim_id = c.claim_id) AS latest_retrieved_on,
       d.key                AS dispute_key,
       (SELECT json_group_array(k) FROM (SELECT t.key AS k FROM claim_tag AS ct JOIN tag AS t ON t.tag_id = ct.tag_id
                                          WHERE ct.claim_id = c.claim_id ORDER BY t.key))           AS tags_json,
       (SELECT json_group_array(k) FROM (SELECT a.code AS k FROM claim_audience AS ca JOIN audience AS a ON a.code = ca.audience
                                          WHERE ca.claim_id = c.claim_id ORDER BY a.sort_order))    AS audiences_json,
       (SELECT json_group_array(k) FROM (SELECT e.key AS k FROM claim_entity AS ce JOIN entity AS e ON e.entity_id = ce.entity_id
                                          WHERE ce.claim_id = c.claim_id ORDER BY ce.ordinal))      AS entities_json
FROM claim AS c
JOIN claim_kind        AS ck ON ck.code = c.kind
JOIN claim_status      AS cs ON cs.code = c.status
JOIN v_claim_evidence  AS ev ON ev.claim_id = c.claim_id
JOIN v_claim_spoils_until AS su ON su.claim_id = c.claim_id
LEFT JOIN v_claim_last_check AS lc ON lc.claim_id = c.claim_id
LEFT JOIN game_version AS gv ON gv.version_id = c.observed_version_id
LEFT JOIN dispute      AS d  ON d.dispute_id = c.dispute_id;

-- Every check with the status before it: "how did our belief change".
CREATE VIEW v_claim_status_history AS
SELECT cc.claim_id,
       c.key           AS claim_key,
       cc.checked_on,
       r.key           AS run_key,
       cc.outcome,
       LAG(cc.status) OVER (PARTITION BY cc.claim_id ORDER BY cc.checked_on, (cc.outcome <> 'initial'), cc.run_id) AS previous_status,
       cc.status,
       gv.label        AS version,
       cc.note
FROM claim_check AS cc
JOIN claim        AS c ON c.claim_id = cc.claim_id
JOIN research_run AS r ON r.run_id = cc.run_id
LEFT JOIN game_version AS gv ON gv.version_id = cc.version_id;

-- Only the transitions.
CREATE VIEW v_claim_status_change AS
SELECT * FROM v_claim_status_history
WHERE previous_status IS NOT NULL AND previous_status <> status;

CREATE VIEW v_entity_card AS
SELECT e.entity_id,
       e.key,
       e.entity_type,
       et.label        AS type_label,
       e.name,
       e.summary,
       e.spoiler,
       e.chapter_number,
       e.is_stub,
       EXISTS (SELECT 1 FROM missable AS m WHERE m.entity_id = e.entity_id)        AS is_missable,
       (SELECT COUNT(*) FROM claim_entity AS ce WHERE ce.entity_id = e.entity_id)  AS claim_count,
       (SELECT json_group_array(a) FROM (SELECT ea.alias AS a FROM entity_alias AS ea
                                          WHERE ea.entity_id = e.entity_id ORDER BY ea.alias)) AS aliases_json
FROM entity AS e
JOIN entity_type AS et ON et.code = e.entity_type;

-- What can still be missed, and before which mission. For the
-- mid-playthrough view: filter by cutoff_chapter / cutoff_story_order
-- against the player's position.
CREATE VIEW v_missable AS
SELECT e.entity_id,
       e.key,
       e.entity_type,
       e.name,
       e.spoiler,
       e.chapter_number,
       m.recovery,
       m.recover_how,
       ce.key            AS cutoff_key,
       ce.entity_type    AS cutoff_type,
       ce.name           AS cutoff_name,
       COALESCE(ch.number, ce.chapter_number) AS cutoff_chapter,
       mi.story_order    AS cutoff_story_order
FROM missable AS m
JOIN entity   AS e ON e.entity_id = m.entity_id
LEFT JOIN entity_relation AS r  ON r.from_entity_id = e.entity_id AND r.relation_type = 'cutoff-before'
LEFT JOIN entity          AS ce ON ce.entity_id = r.to_entity_id
LEFT JOIN mission         AS mi ON mi.entity_id = ce.entity_id
LEFT JOIN chapter         AS ch ON ch.entity_id = ce.entity_id;

-- Checklist items with effective cutoff, missability, chapter, spoiler.
CREATE VIEW v_checklist_item AS
SELECT ci.item_id,
       cl.key                                    AS checklist_key,
       ci.key                                    AS item_key,
       cl.key || '/' || ci.key                   AS progress_key_fallback,
       e.key                                     AS entity_key,
       c.key                                     AS claim_key,
       ci.ordinal,
       COALESCE(ci.label, e.name, c.text)        AS label,
       COALESCE(ci.cutoff_mission_id,
                (SELECT r.to_entity_id FROM entity_relation AS r
                   JOIN mission AS mi ON mi.entity_id = r.to_entity_id
                  WHERE r.from_entity_id = ci.entity_id AND r.relation_type = 'cutoff-before'
                  ORDER BY mi.story_order LIMIT 1)) AS cutoff_mission_id,
       COALESCE(ci.is_missable,
                CASE WHEN ci.entity_id IS NULL THEN NULL
                     ELSE EXISTS (SELECT 1 FROM missable AS m WHERE m.entity_id = ci.entity_id) END) AS is_missable,
       COALESCE(ci.chapter_number, e.chapter_number, c.chapter_from) AS chapter_number,
       MAX(COALESCE(ci.spoiler, 0), COALESCE(e.spoiler, 0), COALESCE(c.spoiler, 0)) AS spoiler,
       COALESCE(ci.platform, c.platform)         AS platform,
       ci.note
FROM checklist_item AS ci
JOIN checklist      AS cl ON cl.checklist_id = ci.checklist_id
LEFT JOIN entity    AS e  ON e.entity_id = ci.entity_id
LEFT JOIN claim     AS c  ON c.claim_id = ci.claim_id;

CREATE VIEW v_dispute_card AS
SELECT d.dispute_id,
       d.key,
       d.question,
       d.settle_by,
       d.opened_on,
       d.resolved_on,
       d.resolution,
       (SELECT COUNT(*) FROM claim AS c WHERE c.dispute_id = d.dispute_id) AS claim_count,
       (SELECT json_group_array(json_object('key', k, 'status', s, 'supports', sc, 'contradicts', cc))
          FROM (SELECT c.key AS k, c.status AS s, ev.support_count AS sc, ev.contradict_count AS cc
                  FROM claim AS c JOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id
                 WHERE c.dispute_id = d.dispute_id ORDER BY c.key)) AS claims_json
FROM dispute AS d;

CREATE VIEW v_patch_impact AS
SELECT p.entity_id      AS patch_id,
       pe.key           AS patch_key,
       pe.name          AS patch_name,
       p.released_on,
       (SELECT json_group_array(k) FROM (SELECT gv.key AS k FROM game_version AS gv
                                          WHERE gv.patch_id = p.entity_id ORDER BY gv.sequence, gv.key)) AS versions_json,
       c.key            AS claim_key,
       cpe.effect,
       c.status         AS claim_status
FROM patch AS p
JOIN entity AS pe ON pe.entity_id = p.entity_id
LEFT JOIN claim_patch_effect AS cpe ON cpe.patch_id = p.entity_id
LEFT JOIN claim              AS c   ON c.claim_id = cpe.claim_id;

CREATE VIEW v_source_card AS
SELECT s.source_id,
       s.key,
       s.url,
       s.title,
       p.name             AS publisher,
       s.kind,
       s.tier,
       st.label           AS tier_label,
       s.author,
       s.published_on,
       co.name            AS community,
       (SELECT MIN(sr.retrieved_on) FROM source_retrieval AS sr WHERE sr.source_id = s.source_id) AS first_retrieved_on,
       (SELECT MAX(sr.retrieved_on) FROM source_retrieval AS sr WHERE sr.source_id = s.source_id) AS last_retrieved_on,
       (SELECT sr.outcome FROM source_retrieval AS sr WHERE sr.source_id = s.source_id
          ORDER BY sr.retrieved_on DESC LIMIT 1)                                                 AS last_outcome,
       (SELECT sm.score FROM source_metric AS sm WHERE sm.source_id = s.source_id
          ORDER BY sm.observed_on DESC LIMIT 1)                                                  AS latest_score,
       (SELECT sm.comment_count FROM source_metric AS sm WHERE sm.source_id = s.source_id
          ORDER BY sm.observed_on DESC LIMIT 1)                                                  AS latest_comment_count,
       (SELECT COUNT(*) FROM claim_source AS cs WHERE cs.source_id = s.source_id)                AS claim_count,
       s.note
FROM source AS s
JOIN publisher   AS p  ON p.publisher_id = s.publisher_id
JOIN source_tier AS st ON st.code = s.tier
LEFT JOIN community AS co ON co.community_id = s.community_id;

-- Search documents. The client normalises (case, diacritics) and
-- indexes these; see the rationale on why search is not FTS5.
CREATE VIEW v_search_doc AS
SELECT 'claim' AS doc_type, c.key, c.text AS title, COALESCE(c.detail, '') AS body,
       (SELECT group_concat(t.key, ' ') FROM claim_tag AS ct JOIN tag AS t ON t.tag_id = ct.tag_id
         WHERE ct.claim_id = c.claim_id) AS extra,
       c.spoiler
FROM claim AS c
UNION ALL
SELECT 'entity', e.key, e.name, COALESCE(e.summary, ''),
       (SELECT group_concat(ea.alias, ' ') FROM entity_alias AS ea WHERE ea.entity_id = e.entity_id),
       e.spoiler
FROM entity AS e
WHERE e.is_stub = 0;


-- =====================================================================
-- 12. INTEGRITY VIEWS
-- chk_*  must be empty or the build fails.
-- warn_* are listed in the build report and do not fail it.
-- Each returns enough to locate the problem by natural key.
-- =====================================================================

-- Status claims more certainty than the evidence allows.
CREATE VIEW chk_status_above_evidence AS
SELECT c.key, c.status, ev.evidence_grade
FROM claim AS c
JOIN claim_status AS s ON s.code = c.status
JOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id
LEFT JOIN claim_status AS g ON g.code = ev.evidence_grade
WHERE s.evidence_rank IS NOT NULL
  AND (g.evidence_rank IS NULL OR s.evidence_rank > g.evidence_rank);

-- Editor set it lower than evidence allows: allowed, but visible.
CREATE VIEW warn_status_below_evidence AS
SELECT c.key, c.status, ev.evidence_grade
FROM claim AS c
JOIN claim_status AS s ON s.code = c.status
JOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id
JOIN claim_status AS g ON g.code = ev.evidence_grade
WHERE s.evidence_rank IS NOT NULL AND s.evidence_rank < g.evidence_rank;

-- No URL, no claim. Debunked claims may rest on contradiction alone, and
-- a lead on a source that only mentions the subject (it says where to look).
CREATE VIEW chk_claim_without_support AS
SELECT c.key, c.status
FROM claim AS c
JOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id
WHERE ev.support_count = 0 AND c.status <> 'debunked'
  AND NOT (c.status = 'lead' AND ev.mention_count > 0);

CREATE VIEW chk_debunked_without_counterevidence AS
SELECT c.key
FROM claim AS c
JOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id
WHERE c.status = 'debunked'
  AND ev.contradict_count = 0
  AND NOT EXISTS (SELECT 1 FROM claim_check AS cc WHERE cc.claim_id = c.claim_id AND cc.outcome = 'refuted');

-- A dispute needs at least two sides.
CREATE VIEW chk_dispute_one_sided AS
SELECT d.key, COUNT(c.claim_id) AS claim_count
FROM dispute AS d
LEFT JOIN claim AS c ON c.dispute_id = d.dispute_id
GROUP BY d.dispute_id
HAVING COUNT(c.claim_id) < 2;

CREATE VIEW warn_dispute_without_settle_by AS
SELECT d.key FROM dispute AS d
WHERE d.resolved_on IS NULL AND (d.settle_by IS NULL OR d.question IS NULL);

-- A checklist row that says it is not missable while its entry's missable
-- window says it is had only inside a mission, or can be lost inside one
-- (schema 9, 10): one of the two is wrong.
CREATE VIEW warn_checklist_row_not_missable_window AS
SELECT cl.key AS checklist, ci.key AS item, e.key AS entity, mi.cutoff_window
FROM checklist_item AS ci
JOIN checklist AS cl ON cl.checklist_id = ci.checklist_id
JOIN entity AS e ON e.entity_id = ci.entity_id
JOIN missable AS mi ON mi.entity_id = ci.entity_id
WHERE ci.is_missable = 0 AND mi.cutoff_window IN ('during', 'risk');

-- An open dispute whose claims are no longer marked disputed (or the reverse).
CREATE VIEW warn_dispute_status_drift AS
SELECT d.key AS dispute_key, c.key AS claim_key, c.status
FROM dispute AS d
JOIN claim AS c ON c.dispute_id = d.dispute_id
WHERE (d.resolved_on IS NULL AND c.status <> 'disputed')
   OR (d.resolved_on IS NOT NULL AND c.status = 'disputed');

CREATE VIEW chk_patched_without_patch AS
SELECT c.key
FROM claim AS c
WHERE c.status = 'patched'
  AND NOT EXISTS (SELECT 1 FROM claim_patch_effect AS e
                  WHERE e.claim_id = c.claim_id AND e.effect IN ('changes', 'invalidates'));

CREATE VIEW warn_invalidated_but_not_patched AS
SELECT c.key, c.status, pe.key AS patch_key
FROM claim_patch_effect AS e
JOIN claim  AS c  ON c.claim_id = e.claim_id
JOIN entity AS pe ON pe.entity_id = e.patch_id
WHERE e.effect = 'invalidates' AND c.status NOT IN ('patched', 'debunked');

-- The history and the current value must agree.
CREATE VIEW chk_claim_without_check AS
SELECT c.key FROM claim AS c
WHERE NOT EXISTS (SELECT 1 FROM claim_check AS cc WHERE cc.claim_id = c.claim_id);

CREATE VIEW chk_status_vs_latest_check AS
SELECT c.key, c.status, lc.last_status, lc.last_checked_on
FROM claim AS c
JOIN v_claim_last_check AS lc ON lc.claim_id = c.claim_id
WHERE c.status <> lc.last_status;

-- first_seen is the earliest publication among the SUPPORTING sources
-- (a contradicting source can be older than the claim it contradicts).
CREATE VIEW chk_first_seen_after_sources AS
SELECT c.key, c.first_seen_on, ev.earliest_support_on
FROM claim AS c
JOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id
WHERE c.first_seen_on > ev.earliest_support_on;

CREATE VIEW warn_first_seen_mismatch AS
SELECT c.key, c.first_seen_on, ev.earliest_support_on
FROM claim AS c
JOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id
WHERE ev.earliest_support_on IS NOT NULL AND c.first_seen_on IS NOT ev.earliest_support_on;

-- Date sanity. The horizon is the latest run's end date, never the
-- wall clock, so the check is deterministic. The floor is 2022-01-01
-- (before the game's announcement); nothing we cite can be older.
CREATE VIEW chk_date_sanity AS
WITH horizon AS (SELECT MAX(ended_on) AS h FROM research_run)
SELECT 'source' AS object, s.url AS key, 'published after a retrieval' AS problem
FROM source AS s JOIN source_retrieval AS sr ON sr.source_id = s.source_id
WHERE s.published_on > sr.retrieved_on
UNION ALL
SELECT 'source', s.url, 'retrieved outside its run'
FROM source AS s JOIN source_retrieval AS sr ON sr.source_id = s.source_id
JOIN research_run AS r ON r.run_id = sr.run_id
WHERE sr.retrieved_on NOT BETWEEN r.started_on AND r.ended_on
UNION ALL
SELECT 'claim', c.key, 'checked outside its run'
FROM claim_check AS cc JOIN claim AS c ON c.claim_id = cc.claim_id
JOIN research_run AS r ON r.run_id = cc.run_id
WHERE cc.checked_on NOT BETWEEN r.started_on AND r.ended_on
UNION ALL
SELECT 'claim', c.key, 'checked before first seen'
FROM claim_check AS cc JOIN claim AS c ON c.claim_id = cc.claim_id
WHERE cc.checked_on < c.first_seen_on
UNION ALL
SELECT 'source', s.url, 'date outside 2022-01-01 .. horizon'
FROM source AS s, horizon
WHERE s.published_on < '2022-01-01' OR s.published_on > horizon.h
UNION ALL
SELECT 'claim', c.key, 'first seen outside 2022-01-01 .. horizon'
FROM claim AS c, horizon
WHERE c.first_seen_on < '2022-01-01' OR c.first_seen_on > horizon.h
UNION ALL
SELECT 'version', gv.key, 'released after horizon'
FROM game_version AS gv, horizon
WHERE gv.released_on > horizon.h
UNION ALL
SELECT 'claim', c.key, 'observed on a version released after the claim was last checked'
FROM claim AS c
JOIN game_version AS gv ON gv.version_id = c.observed_version_id
JOIN v_claim_last_check AS lc ON lc.claim_id = c.claim_id
WHERE gv.released_on > lc.last_checked_on;

-- Typed entities must have their subtype row (the build writes one,
-- all NULLs if need be, for every non-stub entity).
CREATE VIEW chk_missing_subtype_row AS
SELECT e.key, e.entity_type
FROM entity AS e
JOIN entity_type AS et ON et.code = e.entity_type
WHERE e.is_stub = 0 AND et.subtype_table IS NOT NULL
  AND e.entity_id NOT IN (
    SELECT entity_id FROM chapter     UNION ALL SELECT entity_id FROM mission
    UNION ALL SELECT entity_id FROM character   UNION ALL SELECT entity_id FROM region
    UNION ALL SELECT entity_id FROM location    UNION ALL SELECT entity_id FROM weapon
    UNION ALL SELECT entity_id FROM gear        UNION ALL SELECT entity_id FROM vehicle
    UNION ALL SELECT entity_id FROM app         UNION ALL SELECT entity_id FROM system
    UNION ALL SELECT entity_id FROM stat        UNION ALL SELECT entity_id FROM activity
    UNION ALL SELECT entity_id FROM setting     UNION ALL SELECT entity_id FROM control
    UNION ALL SELECT entity_id FROM collectible_set UNION ALL SELECT entity_id FROM collectible
    UNION ALL SELECT entity_id FROM trophy      UNION ALL SELECT entity_id FROM item
    UNION ALL SELECT entity_id FROM cheat       UNION ALL SELECT entity_id FROM patch
    UNION ALL SELECT entity_id FROM media       UNION ALL SELECT entity_id FROM resource);

-- Referenced but never defined: the dangling references of the contract.
CREATE VIEW warn_stub_entity AS
SELECT e.key,
       (SELECT COUNT(*) FROM claim_entity AS ce WHERE ce.entity_id = e.entity_id) AS claim_refs,
       (SELECT COUNT(*) FROM entity_relation AS r
         WHERE r.from_entity_id = e.entity_id OR r.to_entity_id = e.entity_id)  AS relation_refs
FROM entity AS e
WHERE e.is_stub = 1;

-- Escape-hatch discipline.
-- A Standout is built on a base model, never on another Standout.
CREATE VIEW chk_standout_base_is_standout AS
SELECT ev.key AS vehicle_key, eb.key AS base_key
FROM vehicle AS v
JOIN vehicle AS b ON b.entity_id = v.base_vehicle_id
JOIN entity AS ev ON ev.entity_id = v.entity_id
JOIN entity AS eb ON eb.entity_id = b.entity_id
WHERE b.is_standout = 1;

CREATE VIEW chk_fact_attribute_misuse AS
SELECT e.key, f.attribute, fa.entity_type AS allowed_type, fa.value_type
FROM entity_fact AS f
JOIN entity         AS e  ON e.entity_id = f.entity_id
JOIN fact_attribute AS fa ON fa.code = f.attribute
WHERE (fa.entity_type IS NOT NULL AND fa.entity_type <> e.entity_type)
   OR (fa.value_type = 'text'    AND f.value_text IS NULL)
   OR (fa.value_type = 'number'  AND f.value_number IS NULL)
   OR (fa.value_type = 'boolean' AND (f.value_number IS NULL OR f.value_number NOT IN (0, 1)));

-- A recommended value that is not literally one of the options. A warning,
-- not a failure: real recommendations qualify an option ('Jog or Run',
-- 'Off at first'). v2 may add an exact `option` beside the prose value.
CREATE VIEW warn_recommendation_not_an_option AS
SELECT e.key, r.audience, r.value
FROM setting_recommendation AS r
JOIN entity AS e ON e.entity_id = r.setting_id
WHERE EXISTS (SELECT 1 FROM setting_option AS o WHERE o.setting_id = r.setting_id)
  AND NOT EXISTS (SELECT 1 FROM setting_option AS o WHERE o.setting_id = r.setting_id AND o.value = r.value);

CREATE VIEW warn_unsourced_recommendation AS
SELECT e.key, r.audience FROM setting_recommendation AS r
JOIN entity AS e ON e.entity_id = r.setting_id
WHERE r.claim_id IS NULL;

-- Item-level cutoff contradicts the entity's own cutoff relation.
CREATE VIEW chk_checklist_cutoff_conflict AS
SELECT cl.key AS checklist_key, ci.key AS item_key, e.key AS entity_key
FROM checklist_item AS ci
JOIN checklist AS cl ON cl.checklist_id = ci.checklist_id
JOIN entity    AS e  ON e.entity_id = ci.entity_id
WHERE ci.cutoff_mission_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM entity_relation AS r
              WHERE r.from_entity_id = ci.entity_id AND r.relation_type = 'cutoff-before')
  AND NOT EXISTS (SELECT 1 FROM entity_relation AS r
                  WHERE r.from_entity_id = ci.entity_id AND r.relation_type = 'cutoff-before'
                    AND r.to_entity_id = ci.cutoff_mission_id);

-- A retired key must not also be a live key.
CREATE VIEW chk_redirect_shadows_live_key AS
SELECT r.old_key FROM entity_redirect AS r JOIN entity AS e ON e.key = r.old_key
UNION ALL
SELECT r.old_key FROM claim_redirect  AS r JOIN claim  AS c ON c.key = r.old_key
UNION ALL
SELECT r.old_key FROM dispute_redirect AS r JOIN dispute AS d ON d.key = r.old_key;

-- A picture is at least as much of a spoiler as its entry: never a lower
-- grade, and when graded, never an earlier chapter.
CREATE VIEW chk_image_grade_below_entity AS
SELECT i.key, e.key AS entity, i.spoiler, e.spoiler AS entity_spoiler, i.chapter_number, e.chapter_number AS entity_chapter
FROM entity_image AS i JOIN entity AS e ON e.entity_id = i.entity_id
WHERE i.spoiler < e.spoiler
   OR (i.spoiler > 0 AND e.chapter_number IS NOT NULL
       AND (i.chapter_number IS NULL OR i.chapter_number < e.chapter_number));

CREATE VIEW warn_tier_differs_from_publisher AS
SELECT s.url, s.tier, p.name AS publisher, p.default_tier
FROM source AS s JOIN publisher AS p ON p.publisher_id = s.publisher_id
WHERE p.default_tier IS NOT NULL AND p.default_tier <> s.tier;

-- A note graded below an entry it links, where the link raises the note
-- (js/profile.js claimGrade). Not listed:
--   a trophy, which never raises a note (D-041);
--   a navigation link (round three): an entry graded 0 or 1, of a type the
--   page redactor stands in for, other than a chapter or a main, intro or
--   unkinded mission, whose key the note's own key does not spell. The page
--   prints a stand-in for its name, so it gives nothing away.
-- A navigation link the redactor cannot stand in for (the note would print
-- only stand-ins, or a held line) still raises the note in the page; that
-- needs the redactor, and the leak hunt (tools/smoke.js) checks it.
CREATE VIEW warn_claim_spoiler_below_entity AS
SELECT c.key AS claim_key, c.spoiler, e.key AS entity_key, e.spoiler AS entity_spoiler
FROM claim_entity AS ce
JOIN claim  AS c ON c.claim_id = ce.claim_id
JOIN entity AS e ON e.entity_id = ce.entity_id
LEFT JOIN mission AS m ON m.entity_id = e.entity_id
WHERE e.spoiler > c.spoiler
  AND e.entity_type <> 'trophy'
  AND NOT (
    e.spoiler <= 1
    AND e.entity_type IN ('mission', 'character', 'faction', 'location', 'region', 'collectible',
                          'weapon', 'vehicle', 'activity', 'media', 'item', 'gear')
    AND NOT (e.entity_type = 'mission' AND (m.kind IS NULL OR m.kind IN ('main', 'intro')))
    AND instr('-' || substr(c.key, instr(c.key, '.') + 1) || '-',
              '-' || substr(e.key, instr(e.key, ':') + 1) || '-') = 0
  );

-- A guide block that exceeds its guide's spoiler ceiling.
CREATE VIEW warn_guide_block_above_guide AS
SELECT g.key AS guide_key, gs.key AS section_key, b.ordinal,
       COALESCE(c.spoiler, e.spoiler) AS block_spoiler, g.spoiler AS ceiling
FROM guide_block AS b
JOIN guide_section AS gs ON gs.section_id = b.section_id
JOIN guide         AS g  ON g.guide_id = gs.guide_id
LEFT JOIN claim    AS c  ON c.claim_id = b.claim_id
LEFT JOIN entity   AS e  ON e.entity_id = b.entity_id
WHERE COALESCE(c.spoiler, e.spoiler) > g.spoiler;

-- A published guide must not cite claims that are leads or debunked
-- without saying so (debunked appears only in myth sections, by prose).
CREATE VIEW warn_guide_cites_weak_claim AS
SELECT g.key AS guide_key, c.key AS claim_key, c.status
FROM guide_block AS b
JOIN guide_section AS gs ON gs.section_id = b.section_id
JOIN guide         AS g  ON g.guide_id = gs.guide_id
JOIN claim         AS c  ON c.claim_id = b.claim_id
WHERE g.state = 'published' AND c.status IN ('lead', 'debunked') AND b.prose IS NULL;

-- A published guide must not lean on an entity nobody has documented.
CREATE VIEW chk_published_guide_cites_stub AS
SELECT g.key AS guide_key, e.key AS entity_key
FROM guide_block AS b
JOIN guide_section AS gs ON gs.section_id = b.section_id
JOIN guide         AS g  ON g.guide_id = gs.guide_id
JOIN entity        AS e  ON e.entity_id = b.entity_id
WHERE g.state = 'published' AND e.is_stub = 1
UNION ALL
SELECT g.key, e.key
FROM guide_block AS b
JOIN guide_section AS gs ON gs.section_id = b.section_id
JOIN guide         AS g  ON g.guide_id = gs.guide_id
JOIN claim_entity  AS ce ON ce.claim_id = b.claim_id
JOIN entity        AS e  ON e.entity_id = ce.entity_id
WHERE g.state = 'published' AND e.is_stub = 1;

-- A spoils-until point that leaves a gap before the claim's own window
-- opens. Expiring at the end of chapter N while the window opens in
-- chapter N+1 is the normal case for chapter-transition claims.
-- A warning, tip or strategy linked to a closing mission (a cutoff of a
-- missable or a checklist row, or a point of no return) must say when it
-- applies there: a window, or an action (which reads 'before'). A note that
-- also links a thing missable at that mission goes with the thing's row and
-- takes its window, so it needs none. The Before page sorts its notes by it
-- (UX-046 follow-up, schema 11).
CREATE VIEW chk_claim_window_unplaced AS
SELECT DISTINCT c.key, e.key AS mission
FROM claim AS c
JOIN claim_entity AS ce ON ce.claim_id = c.claim_id
JOIN entity AS e ON e.entity_id = ce.entity_id AND e.entity_type = 'mission'
WHERE c.kind IN ('warning', 'tip', 'strategy') AND c.status <> 'debunked'
  AND c.mission_window IS NULL AND c.action IS NULL
  AND (e.entity_id IN (SELECT to_entity_id FROM entity_relation WHERE relation_type = 'cutoff-before')
    OR e.entity_id IN (SELECT cutoff_mission_id FROM checklist_item WHERE cutoff_mission_id IS NOT NULL)
    OR e.entity_id IN (SELECT entity_id FROM mission WHERE is_point_of_no_return = 1))
  AND NOT EXISTS (SELECT 1 FROM claim_entity AS t
                  JOIN entity_relation AS r ON r.from_entity_id = t.entity_id AND r.relation_type = 'cutoff-before' AND r.to_entity_id = e.entity_id
                  WHERE t.claim_id = c.claim_id)
  AND c.claim_id NOT IN (SELECT mi.claim_id FROM missable AS mi
                         JOIN entity_relation AS r ON r.from_entity_id = mi.entity_id AND r.relation_type = 'cutoff-before'
                         WHERE r.to_entity_id = e.entity_id AND mi.claim_id IS NOT NULL)
  AND c.claim_id NOT IN (SELECT ci.claim_id FROM checklist_item AS ci WHERE ci.cutoff_mission_id = e.entity_id AND ci.claim_id IS NOT NULL);

-- A window says when the note applies to a mission: one with none is wrong.
CREATE VIEW chk_claim_window_without_mission AS
SELECT c.key FROM claim AS c
WHERE c.mission_window IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM claim_entity AS ce JOIN entity AS e ON e.entity_id = ce.entity_id
                  WHERE ce.claim_id = c.claim_id AND e.entity_type = 'mission');

CREATE VIEW chk_spoils_until_before_window AS
SELECT c.key, c.chapter_from, su.spoils_until_chapter
FROM claim AS c
JOIN v_claim_spoils_until AS su ON su.claim_id = c.claim_id
WHERE su.spoils_until_chapter + 1 < c.chapter_from;

-- A spoils-until mission the story order does not place (a stranger job,
-- a side job): the reader's bookmark can never pass it, so the claim would
-- never expire by it (round twenty-five). Give it a story mission or a
-- chapter instead.
CREATE VIEW chk_spoils_until_mission_unordered AS
SELECT c.key, e.key AS mission_key, m.kind AS mission_kind
FROM claim   AS c
JOIN mission AS m ON m.entity_id = c.spoils_until_mission_id
JOIN entity  AS e ON e.entity_id = m.entity_id
WHERE m.story_order IS NULL;

-- A valuable row is a reading of its claim. The claim must name the site,
-- and the item when there is one, or the row has drifted from its source.
CREATE VIEW chk_valuable_claim_not_linked AS
SELECT l.key AS location_key, lv.ordinal, c.key AS claim_key, 'claim does not name the site' AS problem
FROM location_valuable AS lv
JOIN entity AS l ON l.entity_id = lv.location_id
JOIN claim  AS c ON c.claim_id = lv.claim_id
WHERE NOT EXISTS (SELECT 1 FROM claim_entity AS ce WHERE ce.claim_id = lv.claim_id AND ce.entity_id = lv.location_id)
UNION ALL
SELECT l.key, lv.ordinal, c.key, 'claim does not name the item ' || i.key
FROM location_valuable AS lv
JOIN entity AS l ON l.entity_id = lv.location_id
JOIN entity AS i ON i.entity_id = lv.item_entity_id
JOIN claim  AS c ON c.claim_id = lv.claim_id
WHERE NOT EXISTS (SELECT 1 FROM claim_entity AS ce WHERE ce.claim_id = lv.claim_id AND ce.entity_id = lv.item_entity_id);

-- A row that states a code or a place as fact needs a claim that is at
-- least reported; a lead or a debunked claim cannot carry a table row.
CREATE VIEW chk_valuable_on_weak_claim AS
SELECT l.key AS location_key, lv.ordinal, c.key AS claim_key, c.status
FROM location_valuable AS lv
JOIN entity AS l ON l.entity_id = lv.location_id
JOIN claim  AS c ON c.claim_id = lv.claim_id
WHERE c.status IN ('lead', 'debunked');

-- A figure on a row says what it is a figure of; a basis or a figure's note
-- with no figure is a slip.
CREATE VIEW chk_valuable_value_basis AS
SELECT l.key AS location_key, lv.ordinal,
       CASE WHEN lv.value_basis IS NULL THEN 'a figure with no value_basis'
            WHEN lv.value_low IS NULL AND lv.value_high IS NULL AND lv.value_basis IS NOT NULL THEN 'a value_basis with no figure'
            WHEN lv.value_note_kind IS NOT NULL AND (lv.value_low IS NOT NULL OR lv.value_high IS NOT NULL) THEN 'a value_note_kind on a row that has its own figure'
            WHEN lv.value_note_kind IS NOT NULL THEN 'a value_note_kind with no value_claim'
            ELSE 'a value_claim with no figure and no value_note_kind' END AS problem
FROM location_valuable AS lv
JOIN entity AS l ON l.entity_id = lv.location_id
WHERE ((lv.value_low IS NOT NULL OR lv.value_high IS NOT NULL) AND (lv.value_basis IS NULL OR lv.value_note_kind IS NOT NULL))
   OR (lv.value_low IS NULL AND lv.value_high IS NULL AND
       (lv.value_basis IS NOT NULL OR (lv.value_claim_id IS NULL) <> (lv.value_note_kind IS NULL)));

-- The note a figure comes from must be about this row: it names the item,
-- or the site when the row has no item. A lead or a debunked note cannot
-- carry a figure.
CREATE VIEW chk_valuable_value_claim AS
SELECT l.key AS location_key, lv.ordinal, c.key AS claim_key,
       CASE WHEN c.status IN ('lead', 'debunked') THEN 'the figure rests on a ' || c.status
            ELSE 'the figure''s note does not name the item or the site' END AS problem
FROM location_valuable AS lv
JOIN entity AS l ON l.entity_id = lv.location_id
JOIN claim  AS c ON c.claim_id = lv.value_claim_id
WHERE c.status IN ('lead', 'debunked')
   OR (lv.value_note_kind IS NULL AND NOT EXISTS (SELECT 1 FROM claim_entity AS ce WHERE ce.claim_id = lv.value_claim_id
                  AND ce.entity_id IN (lv.location_id, COALESCE(lv.item_entity_id, lv.location_id))));

-- A code with no way in recorded, or a way in that is not a code.
CREATE VIEW warn_valuable_code_without_method AS
SELECT l.key AS location_key, lv.ordinal, lv.opens_by, lv.code
FROM location_valuable AS lv
JOIN entity AS l ON l.entity_id = lv.location_id
WHERE (lv.code IS NOT NULL OR lv.code_varies = 1) AND COALESCE(lv.opens_by, '') NOT IN ('code', 'staff');

-- A group word that no entry answers to: readers use the word, the
-- Almanac has no member for it yet. Matches the client's rule (an entry's
-- kind, or a place's listed service).
CREATE VIEW warn_search_group_empty AS
SELECT g.term, g.entity_type, g.kind
FROM search_group AS g
WHERE g.entity_type NOT IN ('checklist', 'guide')
  AND NOT EXISTS (
    SELECT 1 FROM entity AS e
    LEFT JOIN location AS lo ON lo.entity_id = e.entity_id
    LEFT JOIN activity AS ac ON ac.entity_id = e.entity_id
    LEFT JOIN mission  AS mi ON mi.entity_id = e.entity_id
    LEFT JOIN media    AS me ON me.entity_id = e.entity_id
    WHERE e.entity_type = g.entity_type AND e.is_stub = 0
      AND (g.kind IS NULL
           OR lower(g.kind) IN (lower(lo.kind), lower(ac.kind), lower(mi.kind), lower(me.kind))
           OR EXISTS (SELECT 1 FROM location_service AS ls
                      WHERE ls.location_id = e.entity_id AND lower(ls.service) = lower(g.kind))))
UNION ALL
SELECT g.term, g.entity_type, g.kind
FROM search_group AS g
WHERE g.entity_type = 'checklist'
  AND NOT EXISTS (SELECT 1 FROM checklist AS c WHERE g.kind IS NULL OR c.key LIKE g.kind || '%');

-- An entry a reader can open that says nothing: no note names it and
-- nothing is linked to it. A page like that is a dead end (walkthrough
-- defect D3). Report only: research fills these, the count must fall.
CREATE VIEW warn_entry_without_notes AS
SELECT e.entity_type, e.key
FROM entity AS e
WHERE e.is_stub = 0
  AND NOT EXISTS (SELECT 1 FROM claim_entity AS ce WHERE ce.entity_id = e.entity_id)
  AND NOT EXISTS (SELECT 1 FROM entity_relation AS r
                  WHERE r.from_entity_id = e.entity_id OR r.to_entity_id = e.entity_id)
  AND NOT EXISTS (SELECT 1 FROM location_valuable AS lv
                  WHERE lv.location_id = e.entity_id OR lv.item_entity_id = e.entity_id);

-- A graded note the horizon never meets, whose words put a fact in a later
-- chapter (round fifteen). The horizon holds a graded note from past the
-- chapter the reader looks ahead to, but only a note with a chapter: its
-- chapter_from, or the chapter of the story missions it links (js/profile.js
-- noteChapter). With neither, "the Chapter 3 and 4 heists pay ..." reaches a
-- Chapter 1 reader; the redactor stands names in, not chapter numbers. An
-- overview that spans the story may rightly have no chapter: set
-- chapter_from, split the note, or leave it.
CREATE VIEW warn_graded_note_no_chapter AS
SELECT c.key AS claim_key, c.spoiler
FROM claim AS c
WHERE c.spoiler >= 1
  AND c.chapter_from IS NULL
  AND NOT (
    EXISTS (SELECT 1 FROM claim_entity AS ce JOIN mission AS m ON m.entity_id = ce.entity_id
            WHERE ce.claim_id = c.claim_id AND m.story_order IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM claim_entity AS ce JOIN mission AS m ON m.entity_id = ce.entity_id
                    JOIN entity AS e ON e.entity_id = m.entity_id
                    WHERE ce.claim_id = c.claim_id AND m.story_order IS NOT NULL AND e.chapter_number IS NULL)
  )
  AND ((COALESCE(c.text, '') || ' ' || COALESCE(c.detail, '') || ' ' || COALESCE(c.action, '')) GLOB '*Chapter [2-9]*'
    OR (COALESCE(c.text, '') || ' ' || COALESCE(c.detail, '') || ' ' || COALESCE(c.action, '')) GLOB '*Chapters [2-9]*');

-- An action that points into its note's own words ("clear the list"). An
-- action is printed alone exactly when its note is held, so what it points
-- at is not on the page: the line reads as a dead end. The action should say
-- what to do in its own words, at its own grade (round fifteen).
CREATE VIEW warn_action_leans_on_note AS
SELECT c.key AS claim_key, c.spoiler, COALESCE(c.action_spoiler, 0) AS action_spoiler, c.action
FROM claim AS c
WHERE c.action IS NOT NULL
  AND COALESCE(c.action_spoiler, 0) < c.spoiler
  AND (lower(c.action) LIKE '%the list%' OR lower(c.action) LIKE '%this list%' OR lower(c.action) LIKE '%that list%'
       OR lower(c.action) LIKE '%listed above%' OR lower(c.action) LIKE '%listed below%'
       OR lower(c.action) LIKE '%shown above%' OR lower(c.action) LIKE '%shown below%'
       OR lower(c.action) LIKE '%the following%');

