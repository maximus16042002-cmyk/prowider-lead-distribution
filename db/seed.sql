-- Three services, eight providers and the allocation rules from the assignment.
-- ON CONFLICT DO NOTHING: running it again never overwrites live data.

INSERT INTO services (id, name) VALUES (1, 'Service 1'), (2, 'Service 2'), (3, 'Service 3')
ON CONFLICT DO NOTHING;

INSERT INTO providers (id, name, email)
SELECT n, 'Provider ' || n, 'provider' || n || '@example.com' FROM generate_series(1, 8) AS n
ON CONFLICT DO NOTHING;

INSERT INTO provider_services (provider_id, service_id)
SELECT n, CASE WHEN n <= 4 THEN 1 ELSE 2 END FROM generate_series(1, 8) AS n
UNION ALL
SELECT n, 3 FROM generate_series(1, 8) AS n
ON CONFLICT DO NOTHING;

INSERT INTO allocation_rules (service_id, provider_id, kind, position) VALUES
  (1, 1, 'mandatory', 1),
  (1, 2, 'rotation', 1), (1, 3, 'rotation', 2), (1, 4, 'rotation', 3),
  (2, 5, 'mandatory', 1),
  (2, 6, 'rotation', 1), (2, 7, 'rotation', 2), (2, 8, 'rotation', 3),
  (3, 1, 'mandatory', 1), (3, 4, 'mandatory', 2),
  (3, 2, 'rotation', 1), (3, 3, 'rotation', 2), (3, 5, 'rotation', 3),
  (3, 6, 'rotation', 4), (3, 7, 'rotation', 5), (3, 8, 'rotation', 6)
ON CONFLICT DO NOTHING;

INSERT INTO rotation_state (service_id) VALUES (1), (2), (3) ON CONFLICT DO NOTHING;
INSERT INTO subscriptions (provider_id) SELECT id FROM providers ON CONFLICT DO NOTHING;
INSERT INTO app_settings (id) VALUES (true) ON CONFLICT DO NOTHING;
