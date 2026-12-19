export const SQL = `
CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text,
  city text,
  country text
);

CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  sku text,
  category text CHECK (category IN ('coffee', 'brewing', 'supplies', 'accessories')),
  price numeric(10, 2),
  stock integer
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL,
  customer uuid REFERENCES customers (id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('pending', 'paid', 'packed', 'shipped', 'delivered', 'returned', 'cancelled')),
  items integer,
  total numeric(10, 2),
  placed_at date,
  shipped_at date,
  carrier text
);

INSERT INTO customers (id, name, email, city, country) VALUES
  ('60000000-0000-4000-8000-000000000001', 'Olivia Brown', 'olivia.brown@mail.example', 'Toronto', 'CA'),
  ('60000000-0000-4000-8000-000000000002', 'Liam Wilson', 'liam.wilson@mail.example', 'Berlin', 'DE'),
  ('60000000-0000-4000-8000-000000000003', 'Amelia Clarke', 'amelia.clarke@mail.example', 'Dublin', 'IE'),
  ('60000000-0000-4000-8000-000000000004', 'Noah Evans', 'noah.evans@mail.example', 'Austin', 'US'),
  ('60000000-0000-4000-8000-000000000005', 'Mia Hughes', 'mia.hughes@mail.example', 'Manchester', 'GB'),
  ('60000000-0000-4000-8000-000000000006', 'Ethan Wright', 'ethan.wright@mail.example', 'New York', 'US'),
  ('60000000-0000-4000-8000-000000000007', 'Chloe Walker', 'chloe.walker@mail.example', 'London', 'GB'),
  ('60000000-0000-4000-8000-000000000008', 'Lucas Green', 'lucas.green@mail.example', 'Toronto', 'CA'),
  ('60000000-0000-4000-8000-000000000009', 'Ella Hall', 'ella.hall@mail.example', 'Berlin', 'DE'),
  ('60000000-0000-4000-8000-000000000010', 'Mason Wood', 'mason.wood@mail.example', 'Dublin', 'IE'),
  ('60000000-0000-4000-8000-000000000011', 'Zoe King', 'zoe.king@mail.example', 'Austin', 'US'),
  ('60000000-0000-4000-8000-000000000012', 'Leo Baker', 'leo.baker@mail.example', 'Manchester', 'GB'),
  ('60000000-0000-4000-8000-000000000013', 'Ruby Scott', 'ruby.scott@mail.example', 'New York', 'US'),
  ('60000000-0000-4000-8000-000000000014', 'Jack Turner', 'jack.turner@mail.example', 'London', 'GB'),
  ('60000000-0000-4000-8000-000000000015', 'Ivy Price', 'ivy.price@mail.example', 'Toronto', 'CA');

INSERT INTO products (id, name, sku, category, price, stock) VALUES
  ('70000000-0000-4000-8000-000000000001', 'Pour-over kettle', 'KET-01', 'brewing', 48, 14),
  ('70000000-0000-4000-8000-000000000002', 'Ceramic dripper', 'DRP-02', 'brewing', 24, 11),
  ('70000000-0000-4000-8000-000000000003', 'Burr grinder', 'GRN-03', 'brewing', 129, 92),
  ('70000000-0000-4000-8000-000000000004', 'House blend, 1 kg', 'BEA-04', 'coffee', 32, 46),
  ('70000000-0000-4000-8000-000000000005', 'Single origin, 250 g', 'BEA-05', 'coffee', 16, 29),
  ('70000000-0000-4000-8000-000000000006', 'Decaf, 500 g', 'BEA-06', 'coffee', 19, 86),
  ('70000000-0000-4000-8000-000000000007', 'Paper filters, 100', 'FIL-07', 'supplies', 6, 125),
  ('70000000-0000-4000-8000-000000000008', 'Travel mug', 'MUG-08', 'accessories', 22, 90),
  ('70000000-0000-4000-8000-000000000009', 'Scale with timer', 'SCL-09', 'brewing', 55, 64),
  ('70000000-0000-4000-8000-000000000010', 'Gift card', 'GFT-10', 'accessories', 50, 119);

INSERT INTO orders (id, number, customer, status, items, total, placed_at, shipped_at, carrier) VALUES
  ('80000000-0000-4000-8000-000000000001', '#1001', '60000000-0000-4000-8000-000000000013', 'delivered', 2, 98, current_date - 13, current_date - 12, 'UPS'),
  ('80000000-0000-4000-8000-000000000002', '#1002', '60000000-0000-4000-8000-000000000013', 'delivered', 1, 32, current_date - 73, current_date - 70, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000003', '#1003', '60000000-0000-4000-8000-000000000003', 'paid', 4, 340, current_date - 9, NULL, NULL),
  ('80000000-0000-4000-8000-000000000004', '#1004', '60000000-0000-4000-8000-000000000003', 'delivered', 1, 32, current_date - 81, current_date - 79, 'Royal Mail'),
  ('80000000-0000-4000-8000-000000000005', '#1005', '60000000-0000-4000-8000-000000000006', 'delivered', 4, 161, current_date - 82, current_date - 79, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000006', '#1006', '60000000-0000-4000-8000-000000000012', 'delivered', 2, 82, current_date - 77, current_date - 76, 'Royal Mail'),
  ('80000000-0000-4000-8000-000000000007', '#1007', '60000000-0000-4000-8000-000000000009', 'delivered', 4, 230, current_date - 33, current_date - 30, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000008', '#1008', '60000000-0000-4000-8000-000000000013', 'shipped', 3, 121, current_date - 3, current_date - 1, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000009', '#1009', '60000000-0000-4000-8000-000000000012', 'delivered', 4, 245, current_date - 73, current_date - 72, 'Royal Mail'),
  ('80000000-0000-4000-8000-000000000010', '#1010', '60000000-0000-4000-8000-000000000008', 'delivered', 2, 48, current_date - 50, current_date - 48, 'DHL'),
  ('80000000-0000-4000-8000-000000000011', '#1011', '60000000-0000-4000-8000-000000000001', 'delivered', 1, 55, current_date - 50, current_date - 47, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000012', '#1012', '60000000-0000-4000-8000-000000000003', 'cancelled', 1, 22, current_date - 18, NULL, NULL),
  ('80000000-0000-4000-8000-000000000013', '#1013', '60000000-0000-4000-8000-000000000009', 'delivered', 4, 290, current_date - 42, current_date - 40, 'UPS'),
  ('80000000-0000-4000-8000-000000000014', '#1014', '60000000-0000-4000-8000-000000000006', 'delivered', 4, 141, current_date - 62, current_date - 59, 'DHL'),
  ('80000000-0000-4000-8000-000000000015', '#1015', '60000000-0000-4000-8000-000000000011', 'cancelled', 1, 129, current_date - 21, NULL, NULL),
  ('80000000-0000-4000-8000-000000000016', '#1016', '60000000-0000-4000-8000-000000000012', 'paid', 3, 98, current_date - 78, NULL, NULL),
  ('80000000-0000-4000-8000-000000000017', '#1017', '60000000-0000-4000-8000-000000000008', 'cancelled', 3, 67, current_date - 43, NULL, NULL),
  ('80000000-0000-4000-8000-000000000018', '#1018', '60000000-0000-4000-8000-000000000013', 'delivered', 1, 24, current_date - 61, current_date - 58, 'UPS'),
  ('80000000-0000-4000-8000-000000000019', '#1019', '60000000-0000-4000-8000-000000000008', 'shipped', 3, 164, current_date - 46, current_date - 43, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000020', '#1020', '60000000-0000-4000-8000-000000000015', 'delivered', 3, 153, current_date - 43, current_date - 41, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000021', '#1021', '60000000-0000-4000-8000-000000000008', 'delivered', 1, 22, current_date - 35, current_date - 34, 'UPS'),
  ('80000000-0000-4000-8000-000000000022', '#1022', '60000000-0000-4000-8000-000000000009', 'packed', 2, 148, current_date - 4, NULL, NULL),
  ('80000000-0000-4000-8000-000000000023', '#1023', '60000000-0000-4000-8000-000000000004', 'delivered', 4, 219, current_date - 79, current_date - 76, 'USPS'),
  ('80000000-0000-4000-8000-000000000024', '#1024', '60000000-0000-4000-8000-000000000010', 'delivered', 1, 129, current_date - 62, current_date - 59, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000025', '#1025', '60000000-0000-4000-8000-000000000001', 'cancelled', 3, 82, current_date - 26, NULL, NULL),
  ('80000000-0000-4000-8000-000000000026', '#1026', '60000000-0000-4000-8000-000000000008', 'delivered', 3, 313, current_date - 47, current_date - 44, 'Royal Mail'),
  ('80000000-0000-4000-8000-000000000027', '#1027', '60000000-0000-4000-8000-000000000005', 'shipped', 3, 82, current_date - 4, current_date - 1, 'UPS'),
  ('80000000-0000-4000-8000-000000000028', '#1028', '60000000-0000-4000-8000-000000000006', 'shipped', 1, 19, current_date - 84, current_date - 81, 'USPS'),
  ('80000000-0000-4000-8000-000000000029', '#1029', '60000000-0000-4000-8000-000000000008', 'packed', 4, 183, current_date - 1, NULL, NULL),
  ('80000000-0000-4000-8000-000000000030', '#1030', '60000000-0000-4000-8000-000000000006', 'delivered', 4, 151, current_date - 58, current_date - 56, 'Royal Mail'),
  ('80000000-0000-4000-8000-000000000031', '#1031', '60000000-0000-4000-8000-000000000003', 'delivered', 2, 44, current_date - 57, current_date - 54, 'USPS'),
  ('80000000-0000-4000-8000-000000000032', '#1032', '60000000-0000-4000-8000-000000000006', 'delivered', 4, 191, current_date - 12, current_date - 11, 'Royal Mail'),
  ('80000000-0000-4000-8000-000000000033', '#1033', '60000000-0000-4000-8000-000000000015', 'delivered', 3, 313, current_date - 14, current_date - 11, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000034', '#1034', '60000000-0000-4000-8000-000000000011', 'delivered', 3, 183, current_date - 68, current_date - 66, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000035', '#1035', '60000000-0000-4000-8000-000000000014', 'packed', 1, 50, current_date - 1, NULL, NULL),
  ('80000000-0000-4000-8000-000000000036', '#1036', '60000000-0000-4000-8000-000000000009', 'shipped', 4, 164, current_date - 83, current_date - 80, 'Royal Mail'),
  ('80000000-0000-4000-8000-000000000037', '#1037', '60000000-0000-4000-8000-000000000013', 'delivered', 3, 129, current_date - 10, current_date - 7, 'USPS'),
  ('80000000-0000-4000-8000-000000000038', '#1038', '60000000-0000-4000-8000-000000000009', 'cancelled', 4, 199, current_date - 44, NULL, NULL),
  ('80000000-0000-4000-8000-000000000039', '#1039', '60000000-0000-4000-8000-000000000010', 'delivered', 4, 90, current_date - 56, current_date - 54, 'USPS'),
  ('80000000-0000-4000-8000-000000000040', '#1040', '60000000-0000-4000-8000-000000000003', 'delivered', 4, 126, current_date - 28, current_date - 25, 'USPS'),
  ('80000000-0000-4000-8000-000000000041', '#1041', '60000000-0000-4000-8000-000000000008', 'returned', 3, 89, current_date - 84, current_date - 82, 'DHL'),
  ('80000000-0000-4000-8000-000000000042', '#1042', '60000000-0000-4000-8000-000000000014', 'delivered', 4, 104, current_date - 76, current_date - 74, 'Canada Post'),
  ('80000000-0000-4000-8000-000000000043', '#1043', '60000000-0000-4000-8000-000000000012', 'delivered', 3, 88, current_date - 67, current_date - 66, 'USPS'),
  ('80000000-0000-4000-8000-000000000044', '#1044', '60000000-0000-4000-8000-000000000010', 'delivered', 2, 41, current_date - 15, current_date - 14, 'DHL'),
  ('80000000-0000-4000-8000-000000000045', '#1045', '60000000-0000-4000-8000-000000000003', 'cancelled', 4, 79, current_date - 24, NULL, NULL),
  ('80000000-0000-4000-8000-000000000046', '#1046', '60000000-0000-4000-8000-000000000010', 'delivered', 1, 19, current_date - 11, current_date - 8, 'DHL'),
  ('80000000-0000-4000-8000-000000000047', '#1047', '60000000-0000-4000-8000-000000000002', 'returned', 3, 95, current_date - 62, current_date - 61, 'UPS'),
  ('80000000-0000-4000-8000-000000000048', '#1048', '60000000-0000-4000-8000-000000000003', 'shipped', 3, 67, current_date - 3, current_date - 1, 'UPS');
`;
