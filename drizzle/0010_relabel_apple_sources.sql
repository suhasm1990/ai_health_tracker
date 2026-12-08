-- Apple Health data that named no device was filed under "iPhone", including resting heart rate
-- and HRV, which an iPhone cannot measure. Clears those rows so the next sync files each reading
-- under the device Google names, or under "Apple Health" when it names none.
DELETE FROM "data_sources" WHERE "platform" = 'HEALTH_KIT' AND "key" = 'iphone';
