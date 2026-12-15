import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'data');

function round2(n) {
	return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function pad(num, width = 3) {
	return String(num).padStart(width, '0');
}

// Deterministic PRNG (Mulberry32) so every run outputs identical 990 records
function createRng(seed = 20260315) {
	let t = seed >>> 0;
	return function next() {
		t += 0x6D2B79F5;
		let r = Math.imul(t ^ (t >>> 15), 1 | t);
		r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
		return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
	};
}

function pick(rng, list) {
	return list[Math.floor(rng() * list.length)];
}

function intBetween(rng, min, max) {
	return Math.floor(rng() * (max - min + 1)) + min;
}

function addDays(isoDate, days) {
	const d = new Date(isoDate + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

export function buildSeedDataset(referenceToday = '2026-12-15') {
	const rng = createRng(48151623);

	// 1. PRODUCT CATEGORIES (8: cat-001 .. cat-008)
	const categorySpecs = [
		['Industrial Automation', 'AUT', 'PLC controllers, servo drives, industrial HMI panels, and fieldbus gateways.'],
		['Hydraulic Systems', 'HYD', 'High-pressure hydraulic pumps, proportional valves, manifolds, and actuators.'],
		['Electrical Switchgear', 'ELC', 'Low- and medium-voltage circuit breakers, distribution cabinets, and relays.'],
		['Precision Sensors', 'SNS', 'Optical encoders, pressure transducers, laser distance sensors, and vision units.'],
		['Warehouse Robotics', 'ROB', 'Autonomous palletizers, conveyor drive modules, and smart sorting stations.'],
		['Safety & Compliance', 'SFT', 'Light curtains, emergency stop relays, lockout hardware, and gas detectors.'],
		['HVAC & Thermal Control', 'HVC', 'Industrial chillers, heat exchangers, VFD fan controllers, and air filtration.'],
		['Packaging Machinery', 'PKG', 'Automated strapping heads, rotary stretch wrappers, and thermal case sealers.']
	];

	const product_categories = categorySpecs.map(([name, code, description], idx) => ({
		id: `cat-${pad(idx + 1)}`,
		name,
		code,
		description,
		products_count: 0
	}));

	// 2. PRODUCTS (85: prd-001 .. prd-085)
	const nounPrefixes = [
		'MeridianPro', 'Vortex', 'Aegis', 'TitanEdge', 'Chronos', 'Kinetix', 'Helios',
		'AxisCore', 'Valvematic', 'OptiSense', 'GridGuard', 'ThermoFlow', 'PackLine'
	];
	const categoryItems = {
		AUT: ['Modular PLC CPU', 'EtherCAT Servo Drive', '12-inch Industrial HMI', 'IO-Link Master Hub', 'Safety Motion Controller', 'DIN-Rail Edge Gateway', 'Stepper Control Unit', 'Redundant Power Supply', 'Distributed I/O Slice', 'Fieldbus Coupler', 'Torque Servo Motor'],
		HYD: ['Axial Piston Pump', 'Proportional Directional Valve', 'High-Bar Cylinder', 'Hydraulic Power Pack', 'Return-Line Filter Assembly', 'Accumulator Bladder Kit', 'Manifold Block 6-Station', 'Check Valve Cartridge', 'Electro-Hydraulic Actuator', 'Pressure Relief Module', 'Gear Pump Assembly'],
		ELC: ['Molded Case Breaker 400A', 'Motor Contactor 95A', 'Surge Protection Array', 'Smart Energy Meter', 'Busbar Distribution Frame', 'Isolation Transformer 15kVA', 'Soft Starter 45kW', 'Control Relay Bank', 'IP66 Enclosure Cabinet', 'Residual Current Breaker', 'Load Break Switch'],
		SNS: ['Laser Triangulation Sensor', 'Absolute Rotary Encoder', 'Ultrasonic Level Probe', 'Differential Pressure Transmitter', 'Inductive Proximity Array', 'Industrial Smart Camera', 'RTD Temperature Probe', 'Coriolis Flow Meter', 'Vibration Condition Sensor', 'Torque Transducer'],
		ROB: ['6-Axis Robotic Palletizer', 'AMR Payload Deck', 'Belt Conveyor Drive Roller', 'Pneumatic Vacuum Gripper', 'High-Speed Diverter Gate', 'Pallet Lift Module', 'Automated Dock Scanner', 'Linear Gantry Axis', 'Collaborative Pick Arm', 'Vertical Carousel Tray', 'Smart Buffer Conveyor'],
		SFT: ['Type-4 Safety Light Curtain', 'Dual-Channel E-Stop Relay', 'Interlock Guard Switch', 'Multi-Gas Leak Detector', 'Safety Laser Area Scanner', 'Arc-Flash Protection Relay', 'Industrial Signal Beacon', 'Lockout Tagout Station', 'Two-Hand Control Console', 'Pressure Safety Mat'],
		HVC: ['Closed-Loop Process Chiller', 'Brazed Plate Heat Exchanger', 'EC Centrifugal Blower', 'HEPA Terminal Housing', 'Variable Frequency HVAC Drive', 'Glycol Circulation Skid', 'Duct Humidity Controller', 'Motorized Damper Actuator', 'Condensate Recovery Pump', 'Cabinet Cooling Unit'],
		PKG: ['Automatic Pallet Wrapper', 'PET Strapping Head', 'Hot-Melt Case Sealer', 'Print-and-Apply Labeler', 'Checkweigher Rejection Conveyor', 'Carton Erector Frame', 'Vacuum Sealer Chamber', 'Shrink Tunnel Module', 'Foil Induction Sealer', 'Inline Barcode Verifier', 'Bag Filling Weigher']
	};

	const products = [];
	let prdSeq = 1;
	for (let cIdx = 0; cIdx < product_categories.length; cIdx++) {
		const cat = product_categories[cIdx];
		const items = categoryItems[cat.code];
		// 11 items for first 5 categories (55) + 10 items for next 3 categories (30) = 85
		const targetCount = cIdx < 5 ? 11 : 10;
		for (let j = 0; j < targetCount; j++) {
			const id = `prd-${pad(prdSeq)}`;
			const brand = nounPrefixes[(prdSeq + j) % nounPrefixes.length];
			const modelCode = `${100 + prdSeq * 5}`;
			const baseItem = items[j % items.length];
			const name = prdSeq === 1
				? 'MeridianPro 6-Axis Robotic Palletizer X900'
				: `${brand} ${baseItem} ${modelCode}`;
			const sku = `MRD-${cat.code}-${pad(1000 + prdSeq, 4)}`;

			let sale_price;
			let cost_price;
			if (prdSeq === 1) {
				// Mandatory high sale price product scenario
				sale_price = 18500.00;
				cost_price = 12400.00;
			} else if (prdSeq === 45) {
				sale_price = 14250.00;
				cost_price = 9650.00;
			} else {
				cost_price = round2(intBetween(rng, 45, 2400) + (prdSeq % 4) * 0.25);
				const marginFactor = 1.28 + (rng() * 0.34);
				sale_price = round2(cost_price * marginFactor);
			}

			let status = 'Active';
			if (prdSeq >= 74 && prdSeq <= 79) status = 'Inactive';
			else if (prdSeq >= 80 && prdSeq <= 83) status = 'Discontinued';

			let min_stock_qty = intBetween(rng, 8, 25);
			let stock_qty;
			if (prdSeq >= 5 && prdSeq <= 14) {
				// Mandatory low-stock products (0 < stock_qty <= min_stock_qty)
				min_stock_qty = 15;
				stock_qty = (prdSeq % 14) + 1; // 1..14 <= 15
			} else if (prdSeq >= 15 && prdSeq <= 20) {
				// Mandatory out-of-stock products (stock_qty === 0)
				min_stock_qty = 12;
				stock_qty = 0;
			} else {
				stock_qty = min_stock_qty + intBetween(rng, 12, 140);
			}

			const stock_state = stock_qty === 0
				? 'out_of_stock'
				: (stock_qty <= min_stock_qty ? 'low_stock' : 'in_stock');

			products.push({
				id,
				name,
				sku,
				category_id: cat.id,
				description: `${baseItem} engineered for continuous B2B industrial duty (${cat.name}).`,
				sale_price,
				cost_price,
				stock_qty,
				min_stock_qty,
				status,
				stock_state
			});
			prdSeq++;
		}
	}

	// Ensure prd-001 represents high-price robotics/automation cleanly
	for (const cat of product_categories) {
		cat.products_count = products.filter((p) => p.category_id === cat.id).length;
	}

	// 3. CUSTOMERS (32: cus-001 .. cus-032)
	const customerSpecs = [
		['Nordic Steelworks Logistics AB', 'Henrik Lindqvist', 'Sweden', 'Gothenburg', 'Industrigatan 44', 'SE-5564128901', 'Active', 280000, '2023-02-14', 'Key strategic key-account with 14 recurring equipment orders.'],
		['Rheinland Precision Assembly GmbH', 'Claudia Becker', 'Germany', 'Dusseldorf', 'Hansastrasse 118', 'DE-284910233', 'Active', 195000, '2023-05-09', 'High-volume accounts receivable monitoring across multiple open invoices.'],
		['Danube Heavy Fabrication Kft', 'Gabor Kovacs', 'Hungary', 'Gyor', 'Ipari Park 19', 'HU-19482710', 'Suspended', 75000, '2023-08-21', 'Account suspended pending credit review; new order approvals blocked.'],
		['Alpine Autonomous Logistics AG', 'Lukas Meier', 'Switzerland', 'Zurich', 'Technoparkstrasse 7', 'CHE-419203811', 'Active', 650000, '2022-11-03', 'Tier-1 enterprise partner with highest approved credit facility.'],
		['Rotterdam Port Terminal Systems BV', 'Sanne van Dijk', 'Netherlands', 'Rotterdam', 'Maasvlakte Boulevard 210', 'NL-819204712B01', 'Active', 320000, '2023-01-19', 'Automated container handling and hydraulic spares contract.'],
		['Bavaria Mechatronics Werk GmbH', ' Markus Hofmann', 'Germany', 'Munich', 'Frankfurter Ring 82', 'DE-301928441', 'Active', 240000, '2023-03-28', 'Quarterly PLC and precision sensor framework customer.'],
		['Vistula Industrial Packaging Sp. z o.o.', 'Katarzyna Nowak', 'Poland', 'Wroclaw', 'Ul. Fabryczna 63', 'PL-8943019283', 'Active', 160000, '2023-06-11', 'Regional packaging machinery integrator.'],
		['Bohemia Automotive Tooling s.r.o.', 'Tomas Dvorak', 'Czechia', 'Brno', 'Purkynova 105', 'CZ-27910384', 'Active', 180000, '2023-07-04', 'Automotive tier-2 robotics and safety retrofit client.'],
		['Antwerp Chemical Processing NV', ' Pieter Peeters', 'Belgium', 'Antwerp', 'Scheldelaan 302', 'BE-0472918302', 'Active', 290000, '2023-09-15', 'ATEX safety instrumentation and HVAC process cooling.'],
		['Styria Fluid Power Solutions GmbH', 'Andreas Gruber', 'Austria', 'Graz', 'Liebenauer Hauptstrasse 51', 'ATU-68291044', 'Active', 150000, '2023-10-02', 'OEM hydraulic manifold and pump assembly partner.'],
		['Lombardia ColdChain Engineering S.r.l.', 'Matteo Conti', 'Italy', 'Milan', 'Via Mecenate 90', 'IT-09482710964', 'Active', 210000, '2023-11-18', 'Industrial refrigeration and VFD control upgrades.'],
		['Lyon Aerospace Composites SAS', 'Claire Moreau', 'France', 'Lyon', 'Avenue Tony Garnier 47', 'FR-49810293841', 'Active', 310000, '2024-01-08', 'Cleanroom HVAC and precision laser gauging customer.'],
		['Oresund Pharma Packaging A/S', 'Mette Sorensen', 'Denmark', 'Copenhagen', 'Industriparken 29', 'DK-31948201', 'Active', 260000, '2024-02-12', 'GMP compliant packaging lines and vision verification.'],
		['Silesia Mining & Conveyor Sp. z o.o.', 'Piotr Zielinski', 'Poland', 'Katowice', 'Ul. Rozdzienskiego 14', 'PL-6342910482', 'Active', 175000, '2024-03-05', 'Heavy-duty switchgear and conveyor roller spares.'],
		['Stuttgart DriveTech Systems GmbH', 'Julia Schuster', 'Germany', 'Stuttgart', 'Pragstrasse 154', 'DE-219403827', 'Active', 275000, '2024-04-17', 'Servo motion and safety light-curtain standardizer.'],
		['Utrecht Smart Warehousing BV', 'Jeroen Bakker', 'Netherlands', 'Utrecht', 'Reactorweg 38', 'NL-854102938B01', 'Active', 225000, '2024-05-22', 'High-bay warehouse buffer and palletizer operator.'],
		['Linz Metallurgical Controls GmbH', 'Stefan Hofer', 'Austria', 'Linz', 'Stahlstrasse 16', 'ATU-71029385', 'Active', 190000, '2024-06-30', 'Medium-voltage breaker and thermal sensor installations.'],
		['Moravia Food Processing a.s.', 'Eva Svobodova', 'Czechia', 'Olomouc', 'Prumyslova 72', 'CZ-45192038', 'Active', 135000, '2024-07-14', 'Hygienic washdown sensors and case sealers.'],
		['Ghent Bulk Logistics NV', 'Wouter Janssens', 'Belgium', 'Ghent', 'John Kennedylaan 25', 'BE-0519283746', 'Active', 165000, '2024-08-09', 'Port conveyor drives and arc-flash relays.'],
		['Malmo Marine Hydraulics AB', 'Sofia Bergstrom', 'Sweden', 'Malmo', 'Kusthamnsgatan 12', 'SE-5568910234', 'Active', 205000, '2024-09-19', 'Offshore corrosion-resistant hydraulic power packs.'],
		['Hamburg Container Automation GmbH', 'Jan-Philipp Kramer', 'Germany', 'Hamburg', 'Am Sandtorkai 68', 'DE-330192847', 'Active', 340000, '2024-10-07', 'Port crane encoders and redundant PLC systems.'],
		['Basel Fine Chemicals AG', 'Sabine Frei', 'Switzerland', 'Basel', 'Klybeckstrasse 141', 'CHE-298374651', 'Active', 295000, '2024-11-25', 'Coriolis flow metering and multi-gas safety systems.'],
		['Torino Robotics Integration S.p.A.', 'Lorenzo Galli', 'Italy', 'Turin', 'Corso Francia 218', 'IT-10293847561', 'Active', 250000, '2025-01-15', 'Turnkey palletizing cells for consumer goods.'],
		['Toulouse Precision Machining SAS', 'Nicolas Girard', 'France', 'Toulouse', 'Rue Jacqueline Auriol 11', 'FR-71928374650', 'Active', 185000, '2025-02-20', 'CNC spindle chillers and optical encoders.'],
		['Gdansk Shipyard Electrical Sp. z o.o.', 'Marek Kaminski', 'Poland', 'Gdansk', 'Ul. Stoczniowcow 9', 'PL-5832910475', 'Suspended', 60000, '2025-03-11', 'Temporarily suspended pending overdue balance settlement.'],
		['Eindhoven Photonics Assembly BV', 'Lotte Visser', 'Netherlands', 'Eindhoven', 'High Tech Campus 31', 'NL-861928374B01', 'Active', 270000, '2025-04-03', 'Ultra-clean thermal regulation and micro-sensors.'],
		['Salzburg Timber Automation GmbH', 'Florian Steiner', 'Austria', 'Salzburg', 'Gewerbehof 8', 'ATU-74920183', 'Inactive', 95000, '2025-05-18', 'Seasonal sawmill retrofit account currently inactive.'],
		['Aarhus Wind Component Tech A/S', 'Anders Christiansen', 'Denmark', 'Aarhus', 'Sydhavnsgade 19', 'DK-38192045', 'Active', 300000, '2025-06-24', 'Pitch hydraulic cylinders and condition monitoring.'],
		['Dresden Wafer Fab Utilities GmbH', 'Katrin Lehmann', 'Germany', 'Dresden', 'Konigsbrucker Strasse 96', 'DE-349102834', 'Active', 410000, '2025-08-12', 'High-reliability power distribution and pure-water sensors.'],
		['Plzen Brewery Bottling Lines s.r.o.', 'Jakub Prochazka', 'Czechia', 'Plzen', 'U Prazdroje 34', 'CZ-60192834', 'Inactive', 110000, '2025-09-29', 'Completed line upgrade; currently no active procurement cycle.'],
		['Liege Steel Processing SA', 'Olivier Lambert', 'Belgium', 'Liege', 'Quai Timmermans 41', 'BE-0629183745', 'Inactive', 120000, '2025-11-06', 'Legacy account retained for spare parts inquiries.'],
		['Adriatic CleanTech Distribution d.o.o.', 'Marko Petrovic', 'Croatia', 'Zagreb', 'Radnicka Cesta 80', 'HR-81920374651', 'Active', 140000, '2026-11-28', 'Newly onboarded prospect customer with zero orders or projects yet.']
	];

	const customers = customerSpecs.map((spec, idx) => {
		const num = idx + 1;
		const company_name = spec[0].trim();
		const contact_person = spec[1].trim() === 'Marekaminski' ? 'Marek Kaminski' : spec[1].trim();
		const domainSlug = company_name
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.split('-')
			.slice(0, 2)
			.join('-');
		return {
			id: `cus-${pad(num)}`,
			company_name,
			contact_person,
			email: `operations@${domainSlug}.example`,
			phone: `+${30 + (num % 19)} ${100 + num * 3} ${4100 + num * 17}`,
			address: spec[4].charAt(0).toUpperCase() + spec[4].slice(1),
			city: spec[3],
			country: spec[2],
			tax_id: spec[5],
			status: spec[6],
			credit_limit: spec[7],
			registered_at: spec[8],
			notes: spec[9],
			orders_count: 0,
			active_orders_count: 0,
			total_ordered: 0,
			total_paid: 0,
			open_receivables: 0
		};
	});

	// 4. ORDERS (120: ord-001 .. ord-120) & 5. ORDER ITEMS (420: itm-001 .. itm-420)
	// Customer order distribution:
	// - cus-001: EXACTLY 14 orders (ord-001 .. ord-014), all non-cancelled
	// - cus-002: 6 orders (multiple unpaid / partial)
	// - cus-003 (Suspended): 3 historical orders
	// - cus-004 (High credit limit): 6 orders
	// - cus-005 .. cus-031 (27 customers): 91 orders total (3-4 each)
	// - cus-032: EXACTLY 0 orders!
	const orderCustomerList = [];
	for (let i = 0; i < 14; i++) orderCustomerList.push('cus-001');
	for (let i = 0; i < 6; i++) orderCustomerList.push('cus-002');
	for (let i = 0; i < 3; i++) orderCustomerList.push('cus-003');
	for (let i = 0; i < 6; i++) orderCustomerList.push('cus-004');
	// 27 customers * 3 = 81 + 10 extra on cus-005..cus-014 = 91 -> 14 + 6 + 3 + 6 + 91 = 120!
	for (let c = 5; c <= 31; c++) {
		const count = c <= 14 ? 4 : 3;
		for (let k = 0; k < count; k++) orderCustomerList.push(`cus-${pad(c)}`);
	}
	if (orderCustomerList.length !== 120) {
		throw new Error(`Expected 120 order customer assignments, got ${orderCustomerList.length}`);
	}

	// Item count distribution across 120 orders summing to EXACTLY 420:
	// - ord-001: EXACTLY 12 items
	// - remaining 119 orders: 408 items -> 51 orders with 4 items (204) + 68 orders with 3 items (204) = 408! 408 + 12 = 420!
	const itemCounts = [12];
	for (let i = 1; i < 120; i++) {
		itemCounts.push(i <= 51 ? 4 : 3);
	}

	// Usable products for seed items: prd-001 .. prd-084 (leave prd-085 unreferenced so delete-product test has an unreferenced item!)
	const orderableProducts = products.slice(0, 84);

	const orders = [];
	const order_items = [];
	let itmSeq = 1;

	for (let oIdx = 0; oIdx < 120; oIdx++) {
		const ordNum = oIdx + 1;
		const id = `ord-${pad(ordNum)}`;
		const order_number = `ORD-2026-${pad(ordNum, 4)}`;
		const customer_id = orderCustomerList[oIdx];

		// Distribute created_at across all 12 months of 2026 (10 orders per month)
		const month = ((oIdx % 12) + 1);
		const day = Math.min(28, ((oIdx * 7) % 27) + 1);
		const created_at = `2026-${pad(month, 2)}-${pad(day, 2)}`;
		const expected_delivery_at = addDays(created_at, 14 + (oIdx % 21));

		let status;
		if (oIdx === 0) {
			status = 'Approved'; // ord-001 (12 items, active approved order)
		} else if (customer_id === 'cus-001') {
			status = ['Completed', 'Completed', 'Approved', 'Processing', 'Pending'][oIdx % 5];
		} else if (customer_id === 'cus-002') {
			// Multiple unpaid/partial open orders
			status = ['Approved', 'Processing', 'Completed', 'Pending'][oIdx % 4];
		} else if (customer_id === 'cus-003') {
			// Suspended customer has older historical/draft/cancelled orders
			status = ['Completed', 'Draft', 'Cancelled'][oIdx % 3];
		} else if (ordNum % 15 === 0) {
			status = 'Cancelled';
		} else if (ordNum % 13 === 0) {
			status = 'Draft';
		} else if (ordNum % 9 === 0) {
			status = 'Pending';
		} else if (ordNum % 5 === 0) {
			status = 'Processing';
		} else if (ordNum % 3 === 0) {
			status = 'Approved';
		} else {
			status = 'Completed';
		}

		const countForOrder = itemCounts[oIdx];
		const usedInOrder = new Set();
		let subtotal = 0;

		for (let k = 0; k < countForOrder; k++) {
			let pIdx = (oIdx * 5 + k * 7) % orderableProducts.length;
			while (usedInOrder.has(pIdx)) {
				pIdx = (pIdx + 1) % orderableProducts.length;
			}
			usedInOrder.add(pIdx);
			const prod = orderableProducts[pIdx];

			const quantity = prod.sale_price > 8000 ? intBetween(rng, 1, 2) : intBetween(rng, 1, 12);
			// Historical unit_price snapshot: early-year orders preserve historical list price before Q3 price revision on a few SKUs
			const historicalAdjust = (month <= 4 && k === 0 && prod.sale_price > 300) ? 0.95 : 1.0;
			const unit_price = round2(prod.sale_price * historicalAdjust);
			const discount_pct = [0, 0, 0, 5, 10][((oIdx + k) % 5)];
			const line_total = round2(quantity * unit_price * (1 - discount_pct / 100));
			subtotal = round2(subtotal + line_total);

			order_items.push({
				id: `itm-${pad(itmSeq++)}`,
				order_id: id,
				product_id: prod.id,
				quantity,
				unit_price,
				discount_pct,
				line_total
			});
		}

		const tax = round2(subtotal * 0.18);
		const total = round2(subtotal + tax);

		orders.push({
			id,
			order_number,
			customer_id,
			created_at,
			expected_delivery_at,
			status,
			items_count: countForOrder,
			subtotal,
			tax,
			total,
			paid_amount: 0,
			refunded_amount: 0,
			outstanding_amount: status === 'Cancelled' ? 0 : total,
			payment_status: status === 'Cancelled' ? 'Unpaid' : 'Unpaid',
			notes: status === 'Cancelled'
				? 'Cancelled prior to warehouse dispatch per customer procurement change.'
				: `Standard B2B supply order (${countForOrder} line items).`
		});
	}

	// 6. PAYMENTS (90: pay-001 .. pay-090)
	// Accounting rules:
	// - Completed payments count toward order.paid_amount
	// - Pending, Failed, Refunded contribute 0 toward order.paid_amount
	// - Cancelled orders receive NO Completed payments
	// - cus-002 keeps multiple unpaid/partially paid orders
	const payments = [];
	const methods = ['Bank Transfer', 'Bank Transfer', 'Card', 'Cash'];
	let paySeq = 1;

	const nonCancelledOrders = orders.filter((o) => o.status !== 'Cancelled' && o.status !== 'Draft');
	const cancelledOrders = orders.filter((o) => o.status === 'Cancelled');

	// A) ord-001: Partially paid via 2 Completed payments (so ord-001 is a rich multi-payment partial order!)
	{
		const ord1 = orders[0];
		const p1Amt = round2(ord1.total * 0.40);
		const p2Amt = round2(ord1.total * 0.25);
		payments.push({
			id: `pay-${pad(paySeq++)}`,
			payment_number: `PAY-2026-${pad(paySeq - 1, 4)}`,
			customer_id: ord1.customer_id,
			order_id: ord1.id,
			payment_date: addDays(ord1.created_at, 3),
			amount: p1Amt,
			method: 'Bank Transfer',
			status: 'Completed',
			reference_number: `BNK-2026-${10000 + paySeq}`,
			notes: 'Initial 40% mobilization wire transfer.'
		});
		payments.push({
			id: `pay-${pad(paySeq++)}`,
			payment_number: `PAY-2026-${pad(paySeq - 1, 4)}`,
			customer_id: ord1.customer_id,
			order_id: ord1.id,
			payment_date: addDays(ord1.created_at, 10),
			amount: p2Amt,
			method: 'Bank Transfer',
			status: 'Completed',
			reference_number: `BNK-2026-${10000 + paySeq}`,
			notes: 'Second milestone settlement.'
		});
	}

	// B) Distribute remaining 88 payments cleanly across orders
	// Leave cus-002 mostly unpaid (only 1 partial payment on its first order, leaving 5 completely unpaid!)
	let cus002PaidOnce = false;
	for (const ord of nonCancelledOrders) {
		if (paySeq > 84) break;
		if (ord.id === 'ord-001') continue;

		if (ord.customer_id === 'cus-002') {
			if (!cus002PaidOnce) {
				cus002PaidOnce = true;
				payments.push({
					id: `pay-${pad(paySeq++)}`,
					payment_number: `PAY-2026-${pad(paySeq - 1, 4)}`,
					customer_id: ord.customer_id,
					order_id: ord.id,
					payment_date: addDays(ord.created_at, 5),
					amount: round2(ord.total * 0.30),
					method: 'Bank Transfer',
					status: 'Completed',
					reference_number: `BNK-2026-${10000 + paySeq}`,
					notes: 'Partial deposit received; remaining balance open.'
				});
			}
			continue; // Keep other cus-002 orders completely unpaid!
		}

		const mode = paySeq % 9;
		if (mode === 0) {
			// Pending payment (does not reduce outstanding_amount)
			payments.push({
				id: `pay-${pad(paySeq++)}`,
				payment_number: `PAY-2026-${pad(paySeq - 1, 4)}`,
				customer_id: ord.customer_id,
				order_id: ord.id,
				payment_date: addDays(ord.created_at, 4),
				amount: round2(ord.total * 0.50),
				method: methods[paySeq % methods.length],
				status: 'Pending',
				reference_number: `PND-2026-${10000 + paySeq}`,
				notes: 'Awaiting SEPA clearing confirmation.'
			});
		} else if (mode === 4) {
			// Partial Completed payment
			payments.push({
				id: `pay-${pad(paySeq++)}`,
				payment_number: `PAY-2026-${pad(paySeq - 1, 4)}`,
				customer_id: ord.customer_id,
				order_id: ord.id,
				payment_date: addDays(ord.created_at, 6),
				amount: round2(ord.total * 0.50),
				method: methods[paySeq % methods.length],
				status: 'Completed',
				reference_number: `TRX-2026-${10000 + paySeq}`,
				notes: '50% scheduled progress payment.'
			});
		} else if (mode === 7) {
			// Failed attempt followed by no completed payment yet
			payments.push({
				id: `pay-${pad(paySeq++)}`,
				payment_number: `PAY-2026-${pad(paySeq - 1, 4)}`,
				customer_id: ord.customer_id,
				order_id: ord.id,
				payment_date: addDays(ord.created_at, 2),
				amount: ord.total,
				method: 'Card',
				status: 'Failed',
				reference_number: `ERR-2026-${10000 + paySeq}`,
				notes: 'Corporate card limit exceeded; invoice remains open.'
			});
		} else {
			// Full Completed payment
			payments.push({
				id: `pay-${pad(paySeq++)}`,
				payment_number: `PAY-2026-${pad(paySeq - 1, 4)}`,
				customer_id: ord.customer_id,
				order_id: ord.id,
				payment_date: addDays(ord.created_at, 7),
				amount: ord.total,
				method: methods[paySeq % methods.length],
				status: 'Completed',
				reference_number: `TRX-2026-${10000 + paySeq}`,
				notes: 'Full invoice settlement.'
			});
		}
	}

	// Fill remaining slots up to 90 with Refunded & additional second-installment payments
	let refundIdx = 0;
	while (paySeq <= 90) {
		if (refundIdx < 4 && refundIdx < cancelledOrders.length) {
			// Refunded payment on cancelled order (contributes 0 to paid_amount, tracked in refunded_amount)
			const cOrd = cancelledOrders[refundIdx++];
			payments.push({
				id: `pay-${pad(paySeq++)}`,
				payment_number: `PAY-2026-${pad(paySeq - 1, 4)}`,
				customer_id: cOrd.customer_id,
				order_id: cOrd.id,
				payment_date: addDays(cOrd.created_at, 5),
				amount: round2(cOrd.total * 0.50),
				method: 'Bank Transfer',
				status: 'Refunded',
				reference_number: `RFD-2026-${10000 + paySeq}`,
				notes: 'Advance deposit refunded in full upon order cancellation.'
			});
		} else {
			// Add a Refunded or Pending transaction on an unpaid/partial non-cancelled order
			const candidate = nonCancelledOrders.find((o) => {
				const existingCompleted = payments
					.filter((p) => p.order_id === o.id && (p.status === 'Completed' || p.status === 'Pending'))
					.reduce((s, p) => round2(s + p.amount), 0);
				return o.customer_id !== 'cus-002' && existingCompleted === 0;
			});
			if (!candidate) break;
			const isRefund = (paySeq % 2 === 0);
			payments.push({
				id: `pay-${pad(paySeq++)}`,
				payment_number: `PAY-2026-${pad(paySeq - 1, 4)}`,
				customer_id: candidate.customer_id,
				order_id: candidate.id,
				payment_date: addDays(candidate.created_at, 6),
				amount: round2(candidate.total * 0.45),
				method: methods[paySeq % methods.length],
				status: isRefund ? 'Refunded' : 'Completed',
				reference_number: `${isRefund ? 'RFD' : 'TRX'}-2026-${10000 + paySeq}`,
				notes: isRefund
					? 'Partial credit refunded after specification adjustment.'
					: 'First installment cleared.'
			});
		}
	}

	if (payments.length !== 90) {
		throw new Error(`Expected 90 payments, got ${payments.length}`);
	}

	// Recompute order payment rollups & customer financial rollups deterministically
	for (const ord of orders) {
		const ordPayments = payments.filter((p) => p.order_id === ord.id);
		const paid = round2(
			ordPayments
				.filter((p) => p.status === 'Completed')
				.reduce((sum, p) => sum + p.amount, 0)
		);
		const refunded = round2(
			ordPayments
				.filter((p) => p.status === 'Refunded')
				.reduce((sum, p) => sum + p.amount, 0)
		);
		ord.paid_amount = paid;
		ord.refunded_amount = refunded;
		ord.outstanding_amount = ord.status === 'Cancelled' ? 0 : round2(Math.max(0, ord.total - paid));
		ord.payment_status = paid <= 0 ? 'Unpaid' : (paid >= ord.total ? 'Paid' : 'Partial');
	}

	for (const cus of customers) {
		const cusOrders = orders.filter((o) => o.customer_id === cus.id);
		const activeOrders = cusOrders.filter((o) => o.status !== 'Cancelled');
		cus.orders_count = cusOrders.length;
		cus.active_orders_count = activeOrders.length;
		cus.total_ordered = round2(activeOrders.reduce((s, o) => s + o.total, 0));
		cus.total_paid = round2(activeOrders.reduce((s, o) => s + o.paid_amount, 0));
		cus.open_receivables = round2(activeOrders.reduce((s, o) => s + o.outstanding_amount, 0));
	}

	// 7. EMPLOYEES (12: emp-001 .. emp-012)
	const employeeSpecs = [
		['Elena Kostova', 'Operations Director', 'Executive', '2020-03-02', 'Active', null],
		['Martin Weber', 'Head of Fulfilment & Projects', 'Operations', '2021-01-18', 'Active', 'emp-001'],
		['Ana Novak', 'Lead Systems Engineer', 'Engineering', '2021-05-10', 'Active', 'emp-001'],
		['Daniel Richter', 'Senior Field Integration Specialist', 'Engineering', '2021-09-14', 'Active', 'emp-003'],
		['Klara Horvat', 'Key Account Operations Manager', 'Sales & Accounts', '2022-02-07', 'Active', 'emp-001'],
		['Viktor Stojanov', 'Warehouse & Logistics Coordinator', 'Logistics', '2022-06-20', 'Active', 'emp-002'],
		['Laura Lindholm', 'Automation Commissioning Engineer', 'Engineering', '2022-11-01', 'Active', 'emp-003'],
		['Tomasz Kowalski', 'Supply Chain & Inventory Planner', 'Logistics', '2023-03-13', 'Active', 'emp-002'],
		['Miriam Berger', 'Financial Controller & AR Lead', 'Finance', '2023-07-03', 'Active', 'emp-001'],
		['Nikola Jovanovic', 'Project Delivery Coordinator', 'Operations', '2024-01-15', 'Active', 'emp-002'],
		['Svenja Hartmann', 'Quality & Safety Compliance Specialist', 'Engineering', '2024-05-27', 'On Leave', 'emp-003'],
		['Filip Dimitrov', 'Junior Operations Analyst', 'Operations', '2026-11-16', 'Inactive', 'emp-002']
	];

	const employees = employeeSpecs.map((spec, idx) => {
		const num = idx + 1;
		const full_name = spec[0].charAt(0).toUpperCase() + spec[0].slice(1);
		const slug = full_name.toLowerCase().replace(/\s+/g, '.');
		return {
			id: `emp-${pad(num)}`,
			full_name,
			position: spec[1],
			department: spec[2],
			email: `${slug}@meridian.example`,
			phone: `+43 1 590 ${2200 + num * 11}`,
			hire_date: spec[3],
			status: spec[4],
			manager_id: spec[5],
			projects_count: 0,
			active_tasks_count: 0,
			completed_tasks_count: 0,
			overdue_tasks_count: 0,
			workload_level: 'Idle'
		};
	});

	// 8. PROJECTS (8: prj-001 .. prj-008)
	// Mandatory scenarios:
	// - prj-001: Active, EXACTLY 75% progress (6 of 8 tasks Completed)
	// - prj-002: Active, overdue (due_date in past 2025-12-15 < referenceToday, incomplete overdue tasks)
	// - prj-003: Completed (100% tasks Completed)
	// - prj-004: On Hold
	// - prj-005 .. prj-008: Planning, Active, Completed, Cancelled (all 5 statuses represented)
	// Note: Never assign cus-032 or emp-012 so both remain 0-reference entities!
	const projectSpecs = [
		['prj-001', 'Nordic Automated Palletizing Cell Rollout', 'cus-001', 'emp-002', '2026-09-01', '2027-03-15', 'Active', 'Critical', 185000, 'Turnkey 6-axis palletizing cell, safety light curtains, and WMS PLC integration.', 8, 6, false],
		['prj-002', 'Rheinland Hydraulic Press Line Retrofit', 'cus-002', 'emp-003', '2025-09-01', '2025-12-15', 'Active', 'High', 112000, 'Proportional valve upgrade and pressure transducer calibration across 4 press lines.', 8, 3, true],
		['prj-003', 'Alpine Smart Cold-Storage HVAC Commissioning', 'cus-004', 'emp-002', '2026-02-01', '2026-08-30', 'Completed', 'High', 148000, 'Closed-loop chiller skid, VFD blowers, and redundant PLC thermal monitoring.', 8, 8, false],
		['prj-004', 'Rotterdam Terminal Switchgear Modernization', 'cus-005', 'emp-005', '2026-07-15', '2027-02-28', 'On Hold', 'Medium', 96000, 'Low-voltage breaker replacement awaiting port outage window approval.', 8, 2, false],
		['prj-005', 'Hamburg Crane Encoder & Redundancy Upgrade', 'cus-021', 'emp-003', '2026-10-01', '2027-04-20', 'Active', 'Critical', 210000, 'Absolute optical encoders and EtherCAT ring failover across 6 gantry cranes.', 10, 4, false],
		['prj-006', 'Oresund GMP Packaging & Vision Verification', 'cus-013', 'emp-010', '2026-11-10', '2027-05-15', 'Planning', 'Medium', 128000, 'Inline barcode verification, checkweigher integration, and IQ/OQ validation.', 8, 0, false],
		['prj-007', 'Stuttgart Servo Assembly Line Safety Audit', 'cus-015', 'emp-007', '2026-03-01', '2026-09-15', 'Completed', 'Low', 64000, 'Full ISO 13849 safety relay and laser scanner upgrade.', 8, 8, false],
		['prj-008', 'Vistula Legacy Wrapper Decommissioning', 'cus-007', 'emp-006', '2026-04-01', '2026-07-20', 'Cancelled', 'Low', 42000, 'Cancelled after client elected full line replacement under new capex budget.', 7, 2, false]
	];

	const projects = [];
	const tasks = [];
	let tskSeq = 1;

	const taskStageTitles = [
		'Site electrical & mechanical survey',
		'Control schematic & BOM sign-off',
		'Hardware procurement & staging',
		'PLC & fieldbus firmware configuration',
		'Factory acceptance test (FAT)',
		'On-site installation & cabling',
		'Safety interlock & sensor calibration',
		'Site acceptance test (SAT) & handover',
		'Operator training & maintenance manual',
		'Post-go-live telemetry validation'
	];

	// Employees 1..11 get tasks (emp-012 gets ZERO tasks!)
	// Make emp-004 overloaded (>= 8 active tasks) as mandatory high-workload scenario
	const activeAssigneePool = ['emp-004', 'emp-004', 'emp-004', 'emp-007', 'emp-006', 'emp-008', 'emp-010', 'emp-003', 'emp-005', 'emp-009', 'emp-011', 'emp-002', 'emp-001'];

	for (const [id, name, customer_id, manager_id, start_date, due_date, status, priority, budget, description, totalTasks, completedTasks, isOverdueProject] of projectSpecs) {
		projects.push({
			id,
			name,
			description,
			customer_id,
			manager_id,
			start_date,
			due_date,
			status,
			priority,
			budget,
			tasks_count: totalTasks,
			completed_tasks_count: completedTasks,
			overdue_tasks_count: 0,
			progress: totalTasks === 0 ? 0 : Math.round((completedTasks / totalTasks) * 100)
		});

		for (let t = 0; t < totalTasks; t++) {
			const isCompleted = t < completedTasks;
			let taskStatus;
			if (isCompleted) {
				taskStatus = 'Completed';
			} else {
				taskStatus = ['In Progress', 'Todo', 'Review'][t % 3];
			}

			let tStart;
			let tDue;
			if (isOverdueProject && !isCompleted) {
				// Guaranteed overdue (< 2026-01-01 and >= start_date)
				tStart = addDays(start_date, t * 7);
				tDue = addDays(start_date, t * 7 + 28); // in Oct-Dec 2025 (< referenceToday!)
			} else if (isCompleted) {
				tStart = addDays(start_date, t * 5);
				tDue = addDays(tStart, 14);
				if (tDue > due_date) tDue = due_date;
				if (tStart > tDue) tStart = start_date;
			} else {
				// Guaranteed future due_date (>= 2027-01-20 and <= project due_date or >= tStart)
				tStart = '2026-11-15';
				tDue = addDays('2027-01-20', t * 6);
				if (due_date >= tDue) {
					// ok
				} else if (due_date >= '2027-01-05') {
					tDue = due_date;
				}
			}

			// Ensure strict tDue >= tStart invariant
			if (tDue < tStart) tDue = tStart;

			// Leave 2 tasks unassigned (null) to exercise nullable assignee_id; emp-012 NEVER assigned
			let assignee_id;
			if (!isCompleted && tskSeq === 48) {
				assignee_id = null;
			} else if (!isCompleted && t % 2 === 0 && (id === 'prj-002' || id === 'prj-005' || id === 'prj-006')) {
				assignee_id = 'emp-004'; // Concentrates >= 8 active tasks on Daniel Richter (Overloaded)
			} else {
				assignee_id = activeAssigneePool[(tskSeq + t) % activeAssigneePool.length];
			}

			const completed_at = isCompleted ? tDue : null;
			const is_overdue = taskStatus !== 'Completed' && tDue < referenceToday;

			tasks.push({
				id: `tsk-${pad(tskSeq++)}`,
				project_id: id,
				title: `${taskStageTitles[t % taskStageTitles.length]} (${id.toUpperCase()})`,
				description: `${taskStageTitles[t % taskStageTitles.length]} for ${name}.`,
				assignee_id,
				status: taskStatus,
				priority: ['Medium', 'High', 'Critical', 'Low'][(t + tskSeq) % 4],
				start_date: tStart,
				due_date: tDue,
				completed_at,
				is_overdue
			});
		}
	}

	if (tasks.length !== 65) {
		throw new Error(`Expected 65 tasks, got ${tasks.length}`);
	}

	// Recompute project overdue counts & employee workload rollups
	for (const prj of projects) {
		const pTasks = tasks.filter((t) => t.project_id === prj.id);
		const completed = pTasks.filter((t) => t.status === 'Completed').length;
		const overdue = pTasks.filter((t) => t.is_overdue).length;
		prj.tasks_count = pTasks.length;
		prj.completed_tasks_count = completed;
		prj.overdue_tasks_count = overdue;
		prj.progress = pTasks.length === 0 ? 0 : Math.round((completed / pTasks.length) * 100);
	}

	for (const emp of employees) {
		const eTasks = tasks.filter((t) => t.assignee_id === emp.id);
		const activeCount = eTasks.filter((t) => t.status !== 'Completed').length;
		const completedCount = eTasks.filter((t) => t.status === 'Completed').length;
		const overdueCount = eTasks.filter((t) => t.is_overdue).length;

		const projectIds = new Set();
		for (const prj of projects) {
			if (prj.manager_id === emp.id) projectIds.add(prj.id);
		}
		for (const tsk of eTasks) {
			projectIds.add(tsk.project_id);
		}

		emp.projects_count = projectIds.size;
		emp.active_tasks_count = activeCount;
		emp.completed_tasks_count = completedCount;
		emp.overdue_tasks_count = overdueCount;
		emp.workload_level = activeCount === 0
			? 'Idle'
			: (activeCount <= 3 ? 'Balanced' : (activeCount <= 6 ? 'High' : 'Overloaded'));
	}

	// 10. ACTIVITY LOGS (150: act-001 .. act-150)
	const activity_logs = [];
	const actorPool = employees.slice(0, 11); // emp-001 .. emp-011
	let actSeq = 1;

	function pushLog(entity_type, entity_id, entity_url, action, summary, isoTimestamp) {
		const actor = actorPool[actSeq % actorPool.length];
		activity_logs.push({
			id: `act-${pad(actSeq++)}`,
			entity_type,
			entity_id,
			entity_url,
			action,
			summary,
			actor_employee_id: actor.id,
			created_at: isoTimestamp
		});
	}

	// Representative logs across customers, orders, payments, products, projects, tasks, employees
	for (let i = 0; i < 25; i++) {
		const c = customers[i];
		pushLog('customers', c.id, `/customers/${c.id}`, 'created', `Registered enterprise customer ${c.company_name} (${c.country}).`, `2026-07-${pad((i % 28) + 1, 2)}T09:${pad(10 + i, 2)}:00Z`);
	}
	for (let i = 0; i < 45; i++) {
		const o = orders[i];
		const act = o.status === 'Cancelled' ? 'status_changed' : (o.status === 'Approved' ? 'approved' : 'created');
		pushLog('orders', o.id, `/orders/${o.id}`, act, `Order ${o.order_number} (${o.status}) processed for ${o.items_count} line items.`, `2026-09-${pad((i % 28) + 1, 2)}T11:${pad(i % 59, 2)}:00Z`);
	}
	for (let i = 0; i < 30; i++) {
		const p = payments[i];
		pushLog('payments', p.id, `/payments/${p.id}`, 'payment_recorded', `Payment ${p.payment_number} (${p.status}) recorded via ${p.method}.`, `2026-10-${pad((i % 28) + 1, 2)}T14:${pad(i % 59, 2)}:00Z`);
	}
	for (let i = 0; i < 20; i++) {
		const pr = products[i];
		const msg = pr.stock_state === 'out_of_stock'
			? `Stock alert: ${pr.sku} (${pr.name}) reached zero inventory.`
			: (pr.stock_state === 'low_stock'
				? `Low-stock threshold triggered for ${pr.sku} (${pr.stock_qty}/${pr.min_stock_qty} units).`
				: `Catalog pricing and specification verified for ${pr.sku}.`);
		pushLog('products', pr.id, `/products/${pr.id}`, 'updated', msg, `2026-11-${pad((i % 28) + 1, 2)}T08:${pad(15 + i, 2)}:00Z`);
	}
	for (let i = 0; i < 8; i++) {
		const pj = projects[i];
		pushLog('projects', pj.id, `/projects/${pj.id}`, 'updated', `Project "${pj.name}" milestone updated (${pj.progress}% complete).`, `2026-12-${pad(i + 1, 2)}T10:${pad(20 + i, 2)}:00Z`);
	}
	for (let i = 0; i < 16; i++) {
		const tk = tasks[i];
		pushLog('tasks', tk.id, `/projects/${tk.project_id}`, 'status_changed', `Task "${tk.title}" marked as ${tk.status}.`, `2026-12-${pad((i % 13) + 1, 2)}T15:${pad(10 + i, 2)}:00Z`);
	}
	for (let i = 0; i < 6; i++) {
		const em = employees[i];
		pushLog('employees', em.id, `/employees/${em.id}`, 'updated', `Updated operational roster profile for ${em.full_name} (${em.department}).`, `2026-12-14T16:${pad(10 + i * 5, 2)}:00Z`);
	}

	if (activity_logs.length !== 150) {
		throw new Error(`Expected 150 activity_logs, got ${activity_logs.length}`);
	}

	return {
		customers,
		product_categories,
		products,
		orders,
		order_items,
		payments,
		employees,
		projects,
		tasks,
		activity_logs
	};
}

export function writeSeedJsonFiles(dataset, outDir = OUT_DIR) {
	fs.mkdirSync(outDir, { recursive: true });
	const entities = [
		'customers',
		'product_categories',
		'products',
		'orders',
		'order_items',
		'payments',
		'employees',
		'projects',
		'tasks',
		'activity_logs'
	];

	for (const entity of entities) {
		const targetFile = path.join(outDir, `${entity}.json`);
		fs.writeFileSync(targetFile, JSON.stringify(dataset[entity], null, '\t') + '\n', 'utf8');
	}
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
	const dataset = buildSeedDataset('2026-12-15');
	writeSeedJsonFiles(dataset, OUT_DIR);

	const counts = Object.fromEntries(Object.entries(dataset).map(([k, v]) => [k, v.length]));
	const total = Object.values(counts).reduce((a, b) => a + b, 0);
	console.log(`[generate-seed] wrote ${total} records across 10 JSON files in ${path.relative(ROOT_DIR, OUT_DIR)}/:`, counts);
}
