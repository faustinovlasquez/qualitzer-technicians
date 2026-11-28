import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useState } from "react";
import type { User } from "../domain/models";
import { isCustomerAccount, resolveCustomerId } from "../domain/customerAccount";

const storageKey = (sessionKey: string, userId: number): string => `qz.customer-selection.${sessionKey}.${userId}`;

/**
 * Etapa 9: cliente con el que trabaja una persona del cliente. Se recuerda en el teléfono por usuario y empresa; si deja
 * de tener acceso a ese cliente se vuelve a pedir. Para el personal de la empresa no hace nada.
 */
export function useCustomerSelection(user: User | null | undefined, sessionKey: string): {
  customer: boolean;
  ready: boolean;
  customerId: number | null;
  choose: (customerId: number) => void;
  clear: () => void;
} {
  const customer = isCustomerAccount(user);
  const userId = user?.id ?? 0;
  const [chosen, setChosen] = useState<number | null>(null);
  const key = storageKey(sessionKey, userId);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  useEffect(() => {
    if (!customer || userId <= 0) return;
    let active = true;
    AsyncStorage.getItem(key).then((value) => {
      if (!active) return;
      const parsed = value == null ? null : Number(value);
      setChosen(parsed != null && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null);
      setLoadedKey(key);
    }, () => { if (active) setLoadedKey(key); });
    return () => { active = false; };
  }, [customer, userId, key]);
  const ready = !customer || loadedKey === key;
  const choose = useCallback((customerId: number) => {
    setChosen(customerId);
    if (userId > 0) void AsyncStorage.setItem(storageKey(sessionKey, userId), String(customerId)).catch(() => undefined);
  }, [sessionKey, userId]);
  const clear = useCallback(() => {
    setChosen(null);
    if (userId > 0) void AsyncStorage.removeItem(storageKey(sessionKey, userId)).catch(() => undefined);
  }, [sessionKey, userId]);
  return { customer, ready, customerId: customer ? resolveCustomerId(user, chosen) : null, choose, clear };
}
