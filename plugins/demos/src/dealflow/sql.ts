export const SQL = `
CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  domain text,
  sector text CHECK (sector IN ('ai', 'climate', 'devtools', 'fintech', 'health', 'logistics')),
  stage text CHECK (stage IN ('pre_seed', 'seed', 'series_a')),
  hq text
);

CREATE TABLE founders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text,
  role text,
  company uuid REFERENCES companies (id) ON DELETE SET NULL,
  linkedin text
);

CREATE TABLE deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  company uuid REFERENCES companies (id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('sourced', 'first_meeting', 'diligence', 'ic', 'invested', 'passed')),
  round text CHECK (round IN ('pre_seed', 'seed', 'series_a')),
  raise numeric(14, 2),
  check_size numeric(14, 2),
  valuation numeric(14, 2),
  partner text,
  source text CHECK (source IN ('referral', 'inbound', 'outbound', 'event', 'portfolio_founder')),
  first_contact date,
  decided_at date
);

INSERT INTO companies (id, name, domain, sector, stage, hq) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'Quill Labs', 'quill.example', 'devtools', 'seed', 'London'),
  ('a0000000-0000-4000-8000-000000000002', 'Harvest Grid', 'harvestgrid.example', 'climate', 'series_a', 'Berlin'),
  ('a0000000-0000-4000-8000-000000000003', 'Mendwell', 'mendwell.example', 'health', 'pre_seed', 'Boston'),
  ('a0000000-0000-4000-8000-000000000004', 'Ledgerline', 'ledgerline.example', 'fintech', 'seed', 'New York'),
  ('a0000000-0000-4000-8000-000000000005', 'Orbit Freight', 'orbitfreight.example', 'logistics', 'series_a', 'Rotterdam'),
  ('a0000000-0000-4000-8000-000000000006', 'Saltmarsh AI', 'saltmarsh.example', 'ai', 'seed', 'San Francisco'),
  ('a0000000-0000-4000-8000-000000000007', 'Tessellate', 'tessellate.example', 'devtools', 'pre_seed', 'Toronto'),
  ('a0000000-0000-4000-8000-000000000008', 'Kiln Energy', 'kiln.example', 'climate', 'seed', 'Oslo'),
  ('a0000000-0000-4000-8000-000000000009', 'Pocketclinic', 'pocketclinic.example', 'health', 'series_a', 'Austin'),
  ('a0000000-0000-4000-8000-000000000010', 'Brightpay', 'brightpay.example', 'fintech', 'pre_seed', 'Lagos'),
  ('a0000000-0000-4000-8000-000000000011', 'Fieldnote', 'fieldnote.example', 'ai', 'series_a', 'Paris'),
  ('a0000000-0000-4000-8000-000000000012', 'Driftwood Robotics', 'driftwood.example', 'logistics', 'seed', 'Seattle'),
  ('a0000000-0000-4000-8000-000000000013', 'Canopy Health', 'canopy.example', 'health', 'seed', 'Dublin'),
  ('a0000000-0000-4000-8000-000000000014', 'Parcelpoint', 'parcelpoint.example', 'logistics', 'pre_seed', 'Madrid'),
  ('a0000000-0000-4000-8000-000000000015', 'Vellum', 'vellum.example', 'ai', 'seed', 'London'),
  ('a0000000-0000-4000-8000-000000000016', 'Coinwise', 'coinwise.example', 'fintech', 'series_a', 'Singapore'),
  ('a0000000-0000-4000-8000-000000000017', 'Greenloop', 'greenloop.example', 'climate', 'pre_seed', 'Copenhagen'),
  ('a0000000-0000-4000-8000-000000000018', 'Stackyard', 'stackyard.example', 'devtools', 'seed', 'Amsterdam');

INSERT INTO founders (id, name, email, role, company, linkedin) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'Ana Costa', 'ana.costa@quill.example', 'CEO', 'a0000000-0000-4000-8000-000000000001', 'https://linkedin.example/in/ana-costa'),
  ('b0000000-0000-4000-8000-000000000002', 'Ben Adeyemi', 'ben.adeyemi@harvestgrid.example', 'CTO', 'a0000000-0000-4000-8000-000000000002', 'https://linkedin.example/in/ben-adeyemi'),
  ('b0000000-0000-4000-8000-000000000003', 'Chen Wei', 'chen.wei@mendwell.example', 'CEO', 'a0000000-0000-4000-8000-000000000003', 'https://linkedin.example/in/chen-wei'),
  ('b0000000-0000-4000-8000-000000000004', 'Dara Byrne', 'dara.byrne@ledgerline.example', 'CTO', 'a0000000-0000-4000-8000-000000000004', 'https://linkedin.example/in/dara-byrne'),
  ('b0000000-0000-4000-8000-000000000005', 'Eli Navarro', 'eli.navarro@orbitfreight.example', 'CEO', 'a0000000-0000-4000-8000-000000000005', 'https://linkedin.example/in/eli-navarro'),
  ('b0000000-0000-4000-8000-000000000006', 'Farah Haddad', 'farah.haddad@saltmarsh.example', 'CEO', 'a0000000-0000-4000-8000-000000000006', 'https://linkedin.example/in/farah-haddad'),
  ('b0000000-0000-4000-8000-000000000007', 'Gus Lindqvist', 'gus.lindqvist@tessellate.example', 'Co-founder', 'a0000000-0000-4000-8000-000000000007', 'https://linkedin.example/in/gus-lindqvist'),
  ('b0000000-0000-4000-8000-000000000008', 'Hira Shah', 'hira.shah@kiln.example', 'CTO', 'a0000000-0000-4000-8000-000000000008', 'https://linkedin.example/in/hira-shah'),
  ('b0000000-0000-4000-8000-000000000009', 'Ines Duarte', 'ines.duarte@pocketclinic.example', 'CEO', 'a0000000-0000-4000-8000-000000000009', 'https://linkedin.example/in/ines-duarte'),
  ('b0000000-0000-4000-8000-000000000010', 'Jon Park', 'jon.park@brightpay.example', 'Co-founder', 'a0000000-0000-4000-8000-000000000010', 'https://linkedin.example/in/jon-park'),
  ('b0000000-0000-4000-8000-000000000011', 'Kemi Bello', 'kemi.bello@fieldnote.example', 'CEO', 'a0000000-0000-4000-8000-000000000011', 'https://linkedin.example/in/kemi-bello'),
  ('b0000000-0000-4000-8000-000000000012', 'Lars Holm', 'lars.holm@driftwood.example', 'Co-founder', 'a0000000-0000-4000-8000-000000000012', 'https://linkedin.example/in/lars-holm'),
  ('b0000000-0000-4000-8000-000000000013', 'Mira Kapoor', 'mira.kapoor@canopy.example', 'CEO', 'a0000000-0000-4000-8000-000000000013', 'https://linkedin.example/in/mira-kapoor'),
  ('b0000000-0000-4000-8000-000000000014', 'Nils Berg', 'nils.berg@parcelpoint.example', 'CEO', 'a0000000-0000-4000-8000-000000000014', 'https://linkedin.example/in/nils-berg'),
  ('b0000000-0000-4000-8000-000000000015', 'Omar Aziz', 'omar.aziz@vellum.example', 'CTO', 'a0000000-0000-4000-8000-000000000015', 'https://linkedin.example/in/omar-aziz'),
  ('b0000000-0000-4000-8000-000000000016', 'Pia Novak', 'pia.novak@coinwise.example', 'CEO', 'a0000000-0000-4000-8000-000000000016', 'https://linkedin.example/in/pia-novak'),
  ('b0000000-0000-4000-8000-000000000017', 'Quinn Reyes', 'quinn.reyes@greenloop.example', 'CEO', 'a0000000-0000-4000-8000-000000000017', 'https://linkedin.example/in/quinn-reyes'),
  ('b0000000-0000-4000-8000-000000000018', 'Rosa Vidal', 'rosa.vidal@stackyard.example', 'CTO', 'a0000000-0000-4000-8000-000000000018', 'https://linkedin.example/in/rosa-vidal');

INSERT INTO deals (id, name, company, status, round, raise, check_size, valuation, partner, source, first_contact, decided_at) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'Quill Labs seed', 'a0000000-0000-4000-8000-000000000001', 'first_meeting', 'seed', 2100000, 200000, 10500000, 'Avery Stone', 'inbound', current_date - 129, NULL),
  ('c0000000-0000-4000-8000-000000000002', 'Harvest Grid Series A', 'a0000000-0000-4000-8000-000000000002', 'diligence', 'series_a', 19700000, 3950000, 118200000, 'Rowan Hale', 'outbound', current_date - 41, NULL),
  ('c0000000-0000-4000-8000-000000000003', 'Mendwell pre-seed', 'a0000000-0000-4000-8000-000000000003', 'invested', 'pre_seed', 900000, 150000, 3600000, 'Rowan Hale', 'event', current_date - 80, current_date - 48),
  ('c0000000-0000-4000-8000-000000000004', 'Ledgerline seed', 'a0000000-0000-4000-8000-000000000004', 'passed', 'seed', 2400000, NULL, 12000000, 'Sasha Imani', 'event', current_date - 115, current_date - 60),
  ('c0000000-0000-4000-8000-000000000005', 'Orbit Freight Series A', 'a0000000-0000-4000-8000-000000000005', 'ic', 'series_a', 13600000, 3400000, 54400000, 'Sasha Imani', 'outbound', current_date - 54, NULL),
  ('c0000000-0000-4000-8000-000000000006', 'Saltmarsh AI seed', 'a0000000-0000-4000-8000-000000000006', 'sourced', 'seed', 2400000, 500000, 12000000, 'Avery Stone', 'outbound', current_date - 103, NULL),
  ('c0000000-0000-4000-8000-000000000007', 'Tessellate pre-seed', 'a0000000-0000-4000-8000-000000000007', 'sourced', 'pre_seed', 1700000, 400000, 8500000, 'Avery Stone', 'inbound', current_date - 77, NULL),
  ('c0000000-0000-4000-8000-000000000008', 'Kiln Energy seed', 'a0000000-0000-4000-8000-000000000008', 'sourced', 'seed', 3600000, 900000, 21600000, 'Rowan Hale', 'outbound', current_date - 131, NULL),
  ('c0000000-0000-4000-8000-000000000009', 'Pocketclinic Series A', 'a0000000-0000-4000-8000-000000000009', 'passed', 'series_a', 10800000, NULL, 54000000, 'Sasha Imani', 'inbound', current_date - 136, current_date - 82),
  ('c0000000-0000-4000-8000-000000000010', 'Brightpay pre-seed', 'a0000000-0000-4000-8000-000000000010', 'first_meeting', 'pre_seed', 1800000, 350000, 10800000, 'Rowan Hale', 'portfolio_founder', current_date - 87, NULL),
  ('c0000000-0000-4000-8000-000000000011', 'Fieldnote Series A', 'a0000000-0000-4000-8000-000000000011', 'first_meeting', 'series_a', 16200000, 3250000, 81000000, 'Rowan Hale', 'outbound', current_date - 32, NULL),
  ('c0000000-0000-4000-8000-000000000012', 'Driftwood Robotics seed', 'a0000000-0000-4000-8000-000000000012', 'passed', 'seed', 2100000, NULL, 10500000, 'Sasha Imani', 'event', current_date - 48, current_date - 24),
  ('c0000000-0000-4000-8000-000000000013', 'Canopy Health seed', 'a0000000-0000-4000-8000-000000000013', 'invested', 'seed', 2800000, 550000, 11200000, 'Sasha Imani', 'referral', current_date - 116, current_date - 69),
  ('c0000000-0000-4000-8000-000000000014', 'Parcelpoint pre-seed', 'a0000000-0000-4000-8000-000000000014', 'invested', 'pre_seed', 1900000, 400000, 11400000, 'Rowan Hale', 'inbound', current_date - 87, current_date - 43),
  ('c0000000-0000-4000-8000-000000000015', 'Vellum seed', 'a0000000-0000-4000-8000-000000000015', 'diligence', 'seed', 2300000, 450000, 9200000, 'Sasha Imani', 'event', current_date - 47, NULL),
  ('c0000000-0000-4000-8000-000000000016', 'Coinwise Series A', 'a0000000-0000-4000-8000-000000000016', 'first_meeting', 'series_a', 17800000, 2650000, 106800000, 'Sasha Imani', 'event', current_date - 89, NULL),
  ('c0000000-0000-4000-8000-000000000017', 'Greenloop pre-seed', 'a0000000-0000-4000-8000-000000000017', 'invested', 'pre_seed', 1400000, 200000, 11200000, 'Rowan Hale', 'outbound', current_date - 93, current_date - 40),
  ('c0000000-0000-4000-8000-000000000018', 'Stackyard seed', 'a0000000-0000-4000-8000-000000000018', 'sourced', 'seed', 3200000, 300000, 12800000, 'Avery Stone', 'inbound', current_date - 143, NULL);
`;
