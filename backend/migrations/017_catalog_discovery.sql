ALTER TABLE game_catalog_entries
  ADD COLUMN genre text NOT NULL DEFAULT 'other',
  ADD COLUMN publisher text,
  ADD COLUMN launchers text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN editions text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN popularity integer NOT NULL DEFAULT 0 CHECK (popularity BETWEEN 0 AND 1000000);

CREATE INDEX game_catalog_search_idx ON game_catalog_entries
  USING gin (to_tsvector('simple', name_en || ' ' || coalesce(name_fa, '')));

UPDATE game_catalog_entries SET genre='shooter', launchers=ARRAY['steam'], popularity=80
  WHERE slug IN ('pubg','cs2','apex-legends','warzone');
UPDATE game_catalog_entries SET genre='moba', launchers=ARRAY['steam'], popularity=80 WHERE slug='dota2';
UPDATE game_catalog_entries SET genre='shooter', launchers=ARRAY['riot'], popularity=80 WHERE slug='valorant';

INSERT INTO game_catalog_entries (slug,kind,name_en,executables,route_profile,genre,launchers,popularity,editions)
VALUES
 ('world-of-warcraft','game','World of Warcraft',ARRAY['wow.exe','wowclassic.exe'],'resilient','mmorpg',ARRAY['battlenet'],90,ARRAY['Retail','Classic']),
 ('overwatch-2','game','Overwatch 2',ARRAY['overwatch.exe'],'competitive','shooter',ARRAY['battlenet','steam'],85,'{}'),
 ('diablo-iv','game','Diablo IV',ARRAY['diablo iv.exe'],'resilient','arpg',ARRAY['battlenet','steam'],70,'{}'),
 ('diablo-iii','game','Diablo III',ARRAY['diablo iii64.exe'],'resilient','arpg',ARRAY['battlenet'],50,'{}'),
 ('hearthstone','game','Hearthstone',ARRAY['hearthstone.exe'],'balanced','card',ARRAY['battlenet'],55,'{}'),
 ('starcraft-ii','game','StarCraft II',ARRAY['sc2_x64.exe'],'competitive','strategy',ARRAY['battlenet'],55,'{}'),
 ('heroes-of-the-storm','game','Heroes of the Storm',ARRAY['heroesofthestorm_x64.exe'],'competitive','moba',ARRAY['battlenet'],45,'{}'),
 ('league-of-legends','game','League of Legends',ARRAY['league of legends.exe'],'competitive','moba',ARRAY['riot'],90,'{}'),
 ('teamfight-tactics','game','Teamfight Tactics',ARRAY['league of legends.exe'],'balanced','strategy',ARRAY['riot'],65,'{}'),
 ('legends-of-runeterra','game','Legends of Runeterra',ARRAY['lor.exe'],'balanced','card',ARRAY['riot'],40,'{}'),
 ('fortnite','game','Fortnite',ARRAY['fortniteclient-win64-shipping.exe'],'competitive','battle-royale',ARRAY['epic'],90,'{}'),
 ('rocket-league','game','Rocket League',ARRAY['rocketleague.exe'],'competitive','sports',ARRAY['epic','steam'],70,'{}'),
 ('rainbow-six-siege','game','Rainbow Six Siege',ARRAY['rainbowsix.exe'],'competitive','shooter',ARRAY['steam','ubisoft'],75,'{}'),
 ('destiny-2','game','Destiny 2',ARRAY['destiny2.exe'],'resilient','shooter',ARRAY['steam','epic'],70,'{}'),
 ('warframe','game','Warframe',ARRAY['warframe.x64.exe'],'resilient','shooter',ARRAY['steam','epic'],65,'{}'),
 ('gta-online','game','Grand Theft Auto Online',ARRAY['gta5.exe','gta5_enhanced.exe'],'balanced','open-world',ARRAY['steam','epic','rockstar'],85,'{}'),
 ('fivem','game','FiveM',ARRAY['fivem.exe'],'balanced','roleplay',ARRAY['standalone'],65,'{}'),
 ('roblox','game','Roblox',ARRAY['robloxplayerbeta.exe'],'balanced','sandbox',ARRAY['standalone'],85,'{}'),
 ('path-of-exile','game','Path of Exile',ARRAY['pathofexile_x64.exe'],'resilient','arpg',ARRAY['steam','standalone'],65,'{}'),
 ('final-fantasy-xiv','game','Final Fantasy XIV Online',ARRAY['ffxiv_dx11.exe'],'resilient','mmorpg',ARRAY['steam','standalone'],65,'{}'),
 ('elden-ring','game','ELDEN RING',ARRAY['eldenring.exe'],'balanced','action',ARRAY['steam'],75,'{}')
ON CONFLICT (slug) DO NOTHING;
