import type { AssignmentGroup, CustomerAccess, User } from "./models";

/**
 * Personas de un cliente en la app (Plan-mantenimientos-cliente.md, etapa 9). Entran con la cuenta del portal y solo
 * ven Mantenimientos y Equipos de sus clientes. El servidor protege todo (guardia de la etapa 7); aquí solo se decide qué
 * mostrar.
 */
export function isCustomerAccount(user: Pick<User, "accountType"> | null | undefined): boolean {
  return user?.accountType === "CUSTOMER";
}

export function customerAccessList(user: Pick<User, "customerAccess"> | null | undefined): CustomerAccess[] {
  return user?.customerAccess ?? [];
}

/**
 * Cliente con el que se trabaja: el elegido si sigue vigente; si tiene uno solo, ese; si tiene varios y no eligió,
 * ninguno (la app pide elegir).
 */
export function resolveCustomerId(user: Pick<User, "customerAccess"> | null | undefined, chosen: number | null | undefined): number | null {
  const access = customerAccessList(user);
  if (chosen != null && access.some((item) => item.customerId === chosen)) return chosen;
  return access.length === 1 ? access[0].customerId : null;
}

export function customerRole(user: Pick<User, "customerAccess"> | null | undefined, customerId: number | null | undefined): CustomerAccess["role"] | null {
  return customerAccessList(user).find((item) => item.customerId === customerId)?.role ?? null;
}

export function customerName(user: Pick<User, "customerAccess"> | null | undefined, customerId: number | null | undefined): string | null {
  return customerAccessList(user).find((item) => item.customerId === customerId)?.customerName ?? null;
}

/** Solo los mantenimientos del cliente elegido (la lista del servidor ya viene filtrada a lo permitido). */
export function groupsForCustomer<T extends Pick<AssignmentGroup, "type" | "savedCustomerId">>(groups: readonly T[], customerId: number | null): T[] {
  if (customerId == null) return [];
  return groups.filter((group) => group.type === "internal_maintenance" && group.savedCustomerId === customerId);
}

export const CUSTOMER_ROLE_LABEL: Record<CustomerAccess["role"], string> = { ADMIN: "Administrador", OPERATOR: "Operario" };
