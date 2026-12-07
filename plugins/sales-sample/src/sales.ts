import type { SelectOptionColor } from "@repo/contract/field/field-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { SampleServerBinding } from "@repo/plugin-sdk/contributions/samples";

import salesPages from "./sales-pages.json" with { type: "json" };

const option = (value: string, label: string, color: SelectOptionColor) => ({
  color,
  label,
  value,
});

const SQL = `
CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  domain text,
  description text,
  industry text CHECK (industry IN ('software', 'financial_services', 'manufacturing', 'healthcare', 'retail')),
  employees integer,
  annual_revenue numeric(14, 2),
  country text,
  city text,
  latitude double precision,
  longitude double precision
);

CREATE TABLE people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text,
  phone text,
  job_title text,
  company uuid REFERENCES companies (id) ON DELETE SET NULL,
  linkedin text
);

CREATE TABLE deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  amount numeric(12, 2),
  stage text CHECK (stage IN ('lead', 'qualified', 'proposal', 'won', 'lost')),
  close_date date,
  created_at date,
  owner text,
  company uuid REFERENCES companies (id) ON DELETE SET NULL
);

INSERT INTO companies (id, name, domain, description, industry, employees, annual_revenue, country, city, latitude, longitude) VALUES
  ('10000000-0000-4000-8000-000000000001', 'Acme Corp', 'acme.example', 'Developer tools for data teams.', 'software', 120, 12500000, 'US', 'San Francisco', 37.77, -122.42),
  ('10000000-0000-4000-8000-000000000002', 'Globex', 'globex.example', 'Industrial parts and logistics.', 'manufacturing', 860, 98000000, 'US', 'Chicago', 41.88, -87.63),
  ('10000000-0000-4000-8000-000000000003', 'Initech', 'initech.example', 'Payments infrastructure for small banks.', 'financial_services', 45, 4200000, 'US', 'Austin', 30.27, -97.74),
  ('10000000-0000-4000-8000-000000000004', 'Brightline Health', 'brightline.example', 'Clinic scheduling and patient records.', 'healthcare', 310, 27000000, 'US', 'Boston', 42.36, -71.06),
  ('10000000-0000-4000-8000-000000000005', 'Harbor Foods', 'harborfoods.example', 'Grocery delivery for city neighbourhoods.', 'retail', 540, 61000000, 'US', 'New York', 40.71, -74.01),
  ('10000000-0000-4000-8000-000000000006', 'Fernwood Analytics', 'fernwood.example', 'Forecasting software for energy grids.', 'software', 75, 9100000, 'GB', 'London', 51.51, -0.13),
  ('10000000-0000-4000-8000-000000000007', 'Ironbridge Logistics', 'ironbridge.example', 'Freight brokerage across the Midwest.', 'manufacturing', 1200, 140000000, 'DE', 'Hamburg', 53.55, 9.99),
  ('10000000-0000-4000-8000-000000000008', 'Copperleaf Imports', 'copperleaf.example', 'Specialty ingredients for restaurants.', 'retail', 28, 3100000, 'CA', 'Toronto', 43.65, -79.38),
  ('10000000-0000-4000-8000-000000000009', 'Tidewater Robotics', 'tidewater.example', 'Robots for warehouse picking.', 'manufacturing', 230, 33000000, 'AU', 'Sydney', -33.87, 151.21),
  ('10000000-0000-4000-8000-000000000010', 'Lumen Video', 'lumen.example', 'Streaming infrastructure for publishers.', 'software', 60, 5200000, 'FR', 'Paris', 48.86, 2.35),
  ('10000000-0000-4000-8000-000000000011', 'Maple Street Capital', 'maplestreet.example', 'Lending for small businesses.', 'financial_services', 400, 75000000, 'CA', 'Montreal', 45.5, -73.57),
  ('10000000-0000-4000-8000-000000000012', 'Northstar Biotech', 'northstar.example', 'Lab automation for drug discovery.', 'healthcare', 680, 88000000, 'CH', 'Basel', 47.56, 7.59),
  ('10000000-0000-4000-8000-000000000013', 'Sugarloaf Sweets', 'sugarloaf.example', 'Chocolate and seasonal sweets.', 'retail', 950, 120000000, 'BR', 'São Paulo', -23.55, -46.63),
  ('10000000-0000-4000-8000-000000000014', 'Keystone Identity', 'keystone.example', 'Identity verification APIs.', 'software', 150, 18000000, 'US', 'Denver', 39.74, -104.99),
  ('10000000-0000-4000-8000-000000000015', 'Bluefin Insurance', 'bluefin.example', 'Insurance for freelancers.', 'financial_services', 210, 26000000, 'NL', 'Amsterdam', 52.37, 4.9),
  ('10000000-0000-4000-8000-000000000016', 'Summit Electronics', 'summit.example', 'Electronics distribution in Asia-Pacific.', 'manufacturing', 1500, 210000000, 'SG', 'Singapore', 1.35, 103.82),
  ('10000000-0000-4000-8000-000000000017', 'Riverside Dental', 'riverside.example', 'A network of dental practices.', 'healthcare', 90, 11000000, 'US', 'Seattle', 47.61, -122.33),
  ('10000000-0000-4000-8000-000000000018', 'Oakhaven Homes', 'oakhaven.example', 'Homebuilding in Southern California.', 'manufacturing', 330, 47000000, 'US', 'Los Angeles', 34.05, -118.24),
  ('10000000-0000-4000-8000-000000000019', 'Paperworks Supply', 'paperworks.example', 'Paper and office supplies.', 'retail', 180, 14000000, 'IE', 'Dublin', 53.35, -6.26),
  ('10000000-0000-4000-8000-000000000020', 'Cirrus Cloud', 'cirrus.example', 'Managed Kubernetes for startups.', 'software', 40, 2800000, 'JP', 'Tokyo', 35.68, 139.69);

INSERT INTO people (id, name, email, phone, job_title, company, linkedin) VALUES
  ('20000000-0000-4000-8000-000000000001', 'Ava Patel', 'ava.patel@acme.example', '+1 555 0101', 'CTO', '10000000-0000-4000-8000-000000000001', 'https://linkedin.example/in/ava-patel'),
  ('20000000-0000-4000-8000-000000000002', 'Noah Kim', 'noah.kim@acme.example', '+1 555 0102', 'Head of Data', '10000000-0000-4000-8000-000000000001', NULL),
  ('20000000-0000-4000-8000-000000000003', 'Maya Rossi', 'maya.rossi@globex.example', '+1 555 0103', 'VP Operations', '10000000-0000-4000-8000-000000000002', 'https://linkedin.example/in/maya-rossi'),
  ('20000000-0000-4000-8000-000000000004', 'Leo Okafor', 'leo.okafor@initech.example', '+1 555 0104', 'Founder & CEO', '10000000-0000-4000-8000-000000000003', NULL),
  ('20000000-0000-4000-8000-000000000005', 'Grace Liu', 'grace.liu@brightline.example', '+1 555 0105', 'COO', '10000000-0000-4000-8000-000000000004', NULL),
  ('20000000-0000-4000-8000-000000000006', 'Omar Haddad', 'omar.haddad@brightline.example', '+1 555 0106', 'IT Director', '10000000-0000-4000-8000-000000000004', 'https://linkedin.example/in/omar-haddad'),
  ('20000000-0000-4000-8000-000000000007', 'Sofia Martins', 'sofia.martins@harborfoods.example', '+1 555 0107', 'Head of Growth', '10000000-0000-4000-8000-000000000005', NULL),
  ('20000000-0000-4000-8000-000000000008', 'Ethan Brooks', 'ethan.brooks@harborfoods.example', '+1 555 0108', 'CFO', '10000000-0000-4000-8000-000000000005', NULL),
  ('20000000-0000-4000-8000-000000000009', 'Priya Nair', 'priya.nair@fernwood.example', '+1 555 0109', 'CEO', '10000000-0000-4000-8000-000000000006', 'https://linkedin.example/in/priya-nair'),
  ('20000000-0000-4000-8000-000000000010', 'Lucas Weber', 'lucas.weber@fernwood.example', '+1 555 0110', 'Data Engineer', '10000000-0000-4000-8000-000000000006', NULL),
  ('20000000-0000-4000-8000-000000000011', 'Hannah Scott', 'hannah.scott@ironbridge.example', '+1 555 0111', 'VP Procurement', '10000000-0000-4000-8000-000000000007', NULL),
  ('20000000-0000-4000-8000-000000000012', 'Daniel Reyes', 'daniel.reyes@ironbridge.example', '+1 555 0112', 'Operations Manager', '10000000-0000-4000-8000-000000000007', NULL),
  ('20000000-0000-4000-8000-000000000013', 'Chloe Dubois', 'chloe.dubois@copperleaf.example', '+1 555 0113', 'Owner', '10000000-0000-4000-8000-000000000008', 'https://linkedin.example/in/chloe-dubois'),
  ('20000000-0000-4000-8000-000000000014', 'Kenji Sato', 'kenji.sato@tidewater.example', '+1 555 0114', 'CTO', '10000000-0000-4000-8000-000000000009', NULL),
  ('20000000-0000-4000-8000-000000000015', 'Amara Obi', 'amara.obi@tidewater.example', '+1 555 0115', 'Head of Sales', '10000000-0000-4000-8000-000000000009', NULL),
  ('20000000-0000-4000-8000-000000000016', 'Ben Carter', 'ben.carter@lumen.example', '+1 555 0116', 'Founder', '10000000-0000-4000-8000-000000000010', 'https://linkedin.example/in/ben-carter'),
  ('20000000-0000-4000-8000-000000000017', 'Isabel Romero', 'isabel.romero@maplestreet.example', '+1 555 0117', 'Chief Risk Officer', '10000000-0000-4000-8000-000000000011', NULL),
  ('20000000-0000-4000-8000-000000000018', 'Marcus Lee', 'marcus.lee@maplestreet.example', '+1 555 0118', 'VP Engineering', '10000000-0000-4000-8000-000000000011', NULL),
  ('20000000-0000-4000-8000-000000000019', 'Elena Petrova', 'elena.petrova@northstar.example', '+1 555 0119', 'Lab Director', '10000000-0000-4000-8000-000000000012', NULL),
  ('20000000-0000-4000-8000-000000000020', 'Samuel Green', 'samuel.green@northstar.example', '+1 555 0120', 'Procurement Lead', '10000000-0000-4000-8000-000000000012', 'https://linkedin.example/in/samuel-green'),
  ('20000000-0000-4000-8000-000000000021', 'Zoe Turner', 'zoe.turner@sugarloaf.example', '+1 555 0121', 'Head of E-commerce', '10000000-0000-4000-8000-000000000013', NULL),
  ('20000000-0000-4000-8000-000000000022', 'Ravi Shah', 'ravi.shah@sugarloaf.example', '+1 555 0122', 'IT Manager', '10000000-0000-4000-8000-000000000013', NULL),
  ('20000000-0000-4000-8000-000000000023', 'Mia Johansson', 'mia.johansson@keystone.example', '+1 555 0123', 'CEO', '10000000-0000-4000-8000-000000000014', 'https://linkedin.example/in/mia-johansson'),
  ('20000000-0000-4000-8000-000000000024', 'Tom Fischer', 'tom.fischer@keystone.example', '+1 555 0124', 'Security Lead', '10000000-0000-4000-8000-000000000014', NULL),
  ('20000000-0000-4000-8000-000000000025', 'Nadia Hassan', 'nadia.hassan@bluefin.example', '+1 555 0125', 'VP Product', '10000000-0000-4000-8000-000000000015', NULL),
  ('20000000-0000-4000-8000-000000000026', 'Oliver Grant', 'oliver.grant@bluefin.example', '+1 555 0126', 'Underwriting Manager', '10000000-0000-4000-8000-000000000015', NULL),
  ('20000000-0000-4000-8000-000000000027', 'Yuki Tanaka', 'yuki.tanaka@summit.example', '+1 555 0127', 'Supply Chain Director', '10000000-0000-4000-8000-000000000016', 'https://linkedin.example/in/yuki-tanaka'),
  ('20000000-0000-4000-8000-000000000028', 'Carlos Mendes', 'carlos.mendes@summit.example', '+1 555 0128', 'Regional Manager', '10000000-0000-4000-8000-000000000016', NULL),
  ('20000000-0000-4000-8000-000000000029', 'Laura Bianchi', 'laura.bianchi@riverside.example', '+1 555 0129', 'Practice Manager', '10000000-0000-4000-8000-000000000017', NULL),
  ('20000000-0000-4000-8000-000000000030', 'Jacob Walsh', 'jacob.walsh@oakhaven.example', '+1 555 0130', 'President', '10000000-0000-4000-8000-000000000018', NULL),
  ('20000000-0000-4000-8000-000000000031', 'Emily Clarke', 'emily.clarke@oakhaven.example', '+1 555 0131', 'Head of Finance', '10000000-0000-4000-8000-000000000018', 'https://linkedin.example/in/emily-clarke'),
  ('20000000-0000-4000-8000-000000000032', 'Victor Alvarez', 'victor.alvarez@paperworks.example', '+1 555 0132', 'Purchasing Manager', '10000000-0000-4000-8000-000000000019', NULL),
  ('20000000-0000-4000-8000-000000000033', 'Aisha Rahman', 'aisha.rahman@cirrus.example', '+1 555 0133', 'Co-founder', '10000000-0000-4000-8000-000000000020', 'https://linkedin.example/in/aisha-rahman'),
  ('20000000-0000-4000-8000-000000000034', 'Felix Wagner', 'felix.wagner@cirrus.example', '+1 555 0134', 'Platform Engineer', '10000000-0000-4000-8000-000000000020', NULL),
  ('20000000-0000-4000-8000-000000000035', 'Ines Costa', 'ines.costa@acme.example', '+1 555 0135', 'Account Executive', '10000000-0000-4000-8000-000000000001', NULL),
  ('20000000-0000-4000-8000-000000000036', 'George Adams', 'george.adams@globex.example', '+1 555 0136', 'Plant Manager', '10000000-0000-4000-8000-000000000002', NULL),
  ('20000000-0000-4000-8000-000000000037', 'Leila Karimi', 'leila.karimi@initech.example', '+1 555 0137', 'Head of Compliance', '10000000-0000-4000-8000-000000000003', NULL),
  ('20000000-0000-4000-8000-000000000038', 'Henry Moore', NULL, '+1 555 0138', 'Consultant', NULL, NULL),
  ('20000000-0000-4000-8000-000000000039', 'Julia Novak', 'julia.novak@lumen.example', '+1 555 0139', 'Product Manager', '10000000-0000-4000-8000-000000000010', NULL),
  ('20000000-0000-4000-8000-000000000040', 'Sam Okoro', 'sam.okoro@paperworks.example', NULL, 'Store Manager', '10000000-0000-4000-8000-000000000019', NULL);

INSERT INTO deals (id, name, amount, stage, close_date, created_at, owner, company) VALUES
  ('30000000-0000-4000-8000-000000000001', 'Acme annual plan', 24000, 'proposal', current_date + 30, current_date - 38, 'Alex Chen', '10000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000002', 'Globex pilot', 8000, 'qualified', current_date + 45, current_date - 52, 'Sam Rivera', '10000000-0000-4000-8000-000000000002'),
  ('30000000-0000-4000-8000-000000000003', 'Initech expansion', 15000, 'won', current_date - 10, current_date - 95, 'Priya Desai', '10000000-0000-4000-8000-000000000003'),
  ('30000000-0000-4000-8000-000000000004', 'Brightline clinic rollout', 42000, 'proposal', current_date + 21, current_date - 61, 'Jordan Lee', '10000000-0000-4000-8000-000000000004'),
  ('30000000-0000-4000-8000-000000000005', 'Harbor Foods loyalty program', 18500, 'qualified', current_date + 40, current_date - 47, 'Alex Chen', '10000000-0000-4000-8000-000000000005'),
  ('30000000-0000-4000-8000-000000000006', 'Fernwood starter plan', 6000, 'won', current_date - 25, current_date - 120, 'Sam Rivera', '10000000-0000-4000-8000-000000000006'),
  ('30000000-0000-4000-8000-000000000007', 'Ironbridge fleet tracking', 96000, 'lead', current_date + 75, current_date - 22, 'Priya Desai', '10000000-0000-4000-8000-000000000007'),
  ('30000000-0000-4000-8000-000000000008', 'Copperleaf online orders', 3500, 'lost', current_date - 40, current_date - 150, 'Jordan Lee', '10000000-0000-4000-8000-000000000008'),
  ('30000000-0000-4000-8000-000000000009', 'Tidewater analytics add-on', 27000, 'proposal', current_date + 14, current_date - 73, 'Alex Chen', '10000000-0000-4000-8000-000000000009'),
  ('30000000-0000-4000-8000-000000000010', 'Lumen team plan', 9600, 'won', current_date - 5, current_date - 40, 'Sam Rivera', '10000000-0000-4000-8000-000000000010'),
  ('30000000-0000-4000-8000-000000000011', 'Maple Street enterprise', 120000, 'qualified', current_date + 60, current_date - 88, 'Priya Desai', '10000000-0000-4000-8000-000000000011'),
  ('30000000-0000-4000-8000-000000000012', 'Northstar lab integration', 54000, 'lead', current_date + 90, current_date - 15, 'Jordan Lee', '10000000-0000-4000-8000-000000000012'),
  ('30000000-0000-4000-8000-000000000013', 'Sugarloaf holiday campaign', 21000, 'won', current_date - 60, current_date - 190, 'Alex Chen', '10000000-0000-4000-8000-000000000013'),
  ('30000000-0000-4000-8000-000000000014', 'Keystone security review', 33000, 'proposal', current_date + 10, current_date - 57, 'Sam Rivera', '10000000-0000-4000-8000-000000000014'),
  ('30000000-0000-4000-8000-000000000015', 'Bluefin claims portal', 47000, 'qualified', current_date + 35, current_date - 66, 'Priya Desai', '10000000-0000-4000-8000-000000000015'),
  ('30000000-0000-4000-8000-000000000016', 'Summit distributor network', 150000, 'lead', current_date + 120, current_date - 30, 'Jordan Lee', '10000000-0000-4000-8000-000000000016'),
  ('30000000-0000-4000-8000-000000000017', 'Riverside booking widget', 7200, 'lost', current_date - 15, current_date - 110, 'Alex Chen', '10000000-0000-4000-8000-000000000017'),
  ('30000000-0000-4000-8000-000000000018', 'Oakhaven buyer portal', 38000, 'proposal', current_date + 28, current_date - 49, 'Sam Rivera', '10000000-0000-4000-8000-000000000018'),
  ('30000000-0000-4000-8000-000000000019', 'Paperworks reorder automation', 11000, 'qualified', current_date + 50, current_date - 35, 'Priya Desai', '10000000-0000-4000-8000-000000000019'),
  ('30000000-0000-4000-8000-000000000020', 'Cirrus startup plan', 4800, 'won', current_date - 3, current_date - 80, 'Jordan Lee', '10000000-0000-4000-8000-000000000020'),
  ('30000000-0000-4000-8000-000000000021', 'Acme data warehouse seats', 31000, 'lead', current_date + 65, current_date - 26, 'Alex Chen', '10000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000022', 'Globex supplier portal', 64000, 'proposal', current_date + 20, current_date - 70, 'Sam Rivera', '10000000-0000-4000-8000-000000000002'),
  ('30000000-0000-4000-8000-000000000023', 'Initech compliance module', 19000, 'qualified', current_date + 42, current_date - 58, 'Priya Desai', '10000000-0000-4000-8000-000000000003'),
  ('30000000-0000-4000-8000-000000000024', 'Brightline telehealth pilot', 12500, 'lost', current_date - 30, current_date - 140, 'Jordan Lee', '10000000-0000-4000-8000-000000000004'),
  ('30000000-0000-4000-8000-000000000025', 'Ironbridge renewal', 88000, 'won', current_date - 20, current_date - 175, 'Alex Chen', '10000000-0000-4000-8000-000000000007'),
  ('30000000-0000-4000-8000-000000000026', 'Tidewater second site', 45000, 'lead', current_date + 100, current_date - 12, 'Sam Rivera', '10000000-0000-4000-8000-000000000009'),
  ('30000000-0000-4000-8000-000000000027', 'Maple Street API access', 26000, 'won', current_date - 12, current_date - 100, 'Priya Desai', '10000000-0000-4000-8000-000000000011'),
  ('30000000-0000-4000-8000-000000000028', 'Northstar reagent tracking', 17500, 'proposal', current_date + 18, current_date - 44, 'Jordan Lee', '10000000-0000-4000-8000-000000000012'),
  ('30000000-0000-4000-8000-000000000029', 'Summit warehouse sensors', 72000, 'qualified', current_date + 55, current_date - 64, 'Alex Chen', '10000000-0000-4000-8000-000000000016'),
  ('30000000-0000-4000-8000-000000000030', 'Keystone identity bundle', 29000, 'lost', current_date - 8, current_date - 92, 'Sam Rivera', '10000000-0000-4000-8000-000000000014'),
  ('30000000-0000-4000-8000-000000000031', 'Globex parts catalog', 22000, 'won', current_date - 105, current_date - 200, 'Sam Rivera', '10000000-0000-4000-8000-000000000002'),
  ('30000000-0000-4000-8000-000000000032', 'Harbor Foods pilot', 9000, 'won', current_date - 130, current_date - 210, 'Alex Chen', '10000000-0000-4000-8000-000000000005'),
  ('30000000-0000-4000-8000-000000000033', 'Lumen pilot', 5500, 'lost', current_date - 120, current_date - 180, 'Jordan Lee', '10000000-0000-4000-8000-000000000010'),
  ('30000000-0000-4000-8000-000000000034', 'Fernwood data feeds', 14000, 'won', current_date - 150, current_date - 230, 'Priya Desai', '10000000-0000-4000-8000-000000000006'),
  ('30000000-0000-4000-8000-000000000035', 'Copperleaf point of sale', 6800, 'won', current_date - 45, current_date - 120, 'Jordan Lee', '10000000-0000-4000-8000-000000000008'),
  ('30000000-0000-4000-8000-000000000036', 'Keystone audit', 12000, 'lost', current_date - 165, current_date - 240, 'Sam Rivera', '10000000-0000-4000-8000-000000000014');
`;

export const SALES: SampleServerBinding = {
  fields: {
    "companies.annual_revenue": { type: "currency" },
    "companies.description": { type: "long_text" },
    "companies.domain": { type: "url" },
    "companies.country": {
      options: [
        option("US", "United States", "blue"),
        option("CA", "Canada", "red"),
        option("GB", "United Kingdom", "purple"),
        option("IE", "Ireland", "green"),
        option("DE", "Germany", "orange"),
        option("FR", "France", "indigo"),
        option("NL", "Netherlands", "teal"),
        option("CH", "Switzerland", "red"),
        option("BR", "Brazil", "green"),
        option("AU", "Australia", "amber"),
        option("SG", "Singapore", "pink"),
        option("JP", "Japan", "gray"),
      ],
      type: "select",
    },
    "companies.industry": {
      options: [
        option("software", "Software", "blue"),
        option("financial_services", "Financial services", "green"),
        option("manufacturing", "Manufacturing", "orange"),
        option("healthcare", "Healthcare", "red"),
        option("retail", "Retail", "purple"),
      ],
      type: "select",
    },
    "deals.amount": { type: "currency" },
    "deals.stage": {
      options: [
        option("lead", "Lead", "gray"),
        option("qualified", "Qualified", "blue"),
        option("proposal", "Proposal", "amber"),
        option("won", "Won", "green"),
        option("lost", "Lost", "red"),
      ],
      type: "select",
    },
    "people.email": { type: "email" },
    "people.linkedin": { type: "url" },
    "people.phone": { type: "phone" },
  },
  objects: {
    companies: { icon: "building-2" },
    deals: { icon: "handshake" },
    people: { icon: "user" },
  },
  plugin: jsonObjectSchema.parse(salesPages),
  sql: SQL,
  views: [
    { name: "Pipeline", options: { groupBy: "stage" }, table: "deals", type: "kanban/board" },
  ],
};
