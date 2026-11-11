const store = new Map<string, string>();

export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1;

export interface SecureStoreOptions {
  readonly keychainAccessible?: number;
}

export const getItemAsync = async (key: string): Promise<string | null> =>
  store.get(key) ?? null;

export const setItemAsync = async (key: string, value: string): Promise<void> => {
  store.set(key, value);
};

export const deleteItemAsync = async (key: string): Promise<void> => {
  store.delete(key);
};
