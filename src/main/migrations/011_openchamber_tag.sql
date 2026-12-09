-- 011_openchamber_tag.sql — деятельность в OpenChamber считается работой
--
-- Время OpenChamber пишется отдельным приложением: лента окон на Mac его
-- не видит, когда работают с телефона. По умолчанию это работа — писал же
-- сам. Пользователь может перетегировать приложение в интерфейсе, INSERT
-- OR IGNORE его выбор не затирает.

INSERT OR IGNORE INTO app_tags (target_type, target_key, tag)
VALUES ('app', 'OpenChamber', 'work');
