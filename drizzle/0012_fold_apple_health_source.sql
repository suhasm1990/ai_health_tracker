-- Apple data that names no device was kept as a separate "Apple Health" source. It now goes to
-- the Apple Watch (heart and sleep readings) or the iPhone (everything else), so the next read
-- refiles it there. Rows are rebuilt from Google on the next sync or Devices view.
DELETE FROM "data_sources" WHERE "platform" = 'HEALTH_KIT' AND "key" = 'apple health';
