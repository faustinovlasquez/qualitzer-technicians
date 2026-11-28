import assert from "node:assert/strict";
import { test } from "node:test";
import { customerRole, groupsForCustomer, isCustomerAccount, resolveCustomerId } from "../src/domain/customerAccount";
import { customerEquipmentSchema, userSchema } from "../server/contracts";

const access = [
  { customerId: 10, customerName: "Minera Norte", role: "ADMIN" as const },
  { customerId: 20, customerName: "Constructora Sur", role: "OPERATOR" as const },
];

test("persona del cliente: se reconoce solo con accountType CUSTOMER", () => {
  assert.equal(isCustomerAccount({ accountType: "CUSTOMER" }), true);
  assert.equal(isCustomerAccount({ accountType: "SYSTEM" }), false);
  assert.equal(isCustomerAccount({}), false);
  assert.equal(isCustomerAccount(null), false);
});

test("cliente elegido: el guardado si sigue vigente; con uno solo, ese; con varios sin elegir, ninguno", () => {
  assert.equal(resolveCustomerId({ customerAccess: access }, 20), 20);
  assert.equal(resolveCustomerId({ customerAccess: access }, 99), null);
  assert.equal(resolveCustomerId({ customerAccess: access }, null), null);
  assert.equal(resolveCustomerId({ customerAccess: [access[0]] }, null), 10);
  assert.equal(resolveCustomerId({ customerAccess: [] }, 10), null);
  assert.equal(customerRole({ customerAccess: access }, 20), "OPERATOR");
});

test("solo los mantenimientos del cliente elegido", () => {
  const groups = [
    { id: "maintenance-1", type: "internal_maintenance" as const, savedCustomerId: 10 },
    { id: "maintenance-2", type: "internal_maintenance" as const, savedCustomerId: 20 },
    { id: "maintenance-3", type: "internal_maintenance" as const, savedCustomerId: null },
    { id: "ot-4", type: "external_ot" as const, savedCustomerId: 10 },
  ];
  assert.deepEqual(groupsForCustomer(groups, 10).map((group) => group.id), ["maintenance-1"]);
  assert.deepEqual(groupsForCustomer(groups, null), []);
});

test("el gateway deja pasar el tipo de cuenta y los clientes; ignora valores inválidos", () => {
  const base = { id: 5, workerId: 7, name: "Ana", lastnames: "Pérez", email: "ana@cliente.cl", role: { name: "Persona de cliente" },
    accessBranchs: [{ id: 1, name: "Casa matriz" }], system: { name: "QZ", timezone: "America/Santiago" } };
  const parsed = userSchema.parse({ ...base, accountType: "CUSTOMER", customerAccess: access });
  assert.equal(parsed.accountType, "CUSTOMER");
  assert.deepEqual(parsed.customerAccess, access);
  const staff = userSchema.parse(base);
  assert.equal(staff.accountType, undefined);
  const invalid = userSchema.parse({ ...base, accountType: "ROOT", customerAccess: [{ customerId: -1 }] });
  assert.equal(invalid.accountType, undefined);
  assert.equal(invalid.customerAccess, undefined);
});

test("equipos del cliente: solo los campos de la pantalla y estados conocidos", () => {
  const parsed = customerEquipmentSchema.parse({ items: [{
    equipmentId: 167, label: "VFPS-73", identification: "VFPS-73", internalNumber: null, typeName: "Tractor", manufacturerName: "John Deere", modelName: "7M230",
    status: "APPROVED", reference: null, worksiteName: "Faena Norte", worksiteAddress: null, since: "2026-11-20", imageUrl: "https://example.com/a.jpg",
    measurementType: "hourmeter", lastReading: { hourmeter: 1818, odometer: null, date: "2026-11-20" }, implements: ["Pala"], contactPhone: "+569" }] });
  assert.equal(parsed.items[0].status, "APPROVED");
  assert.equal((parsed.items[0] as unknown as Record<string, unknown>).contactPhone, undefined);
  assert.throws(() => customerEquipmentSchema.parse({ items: [{ equipmentId: 1, label: "x", status: "OTHER" }] }));
});
