// FIFO-bounded memo insert: when the map is full, the oldest key makes room.
// Updating an existing key never evicts.
export function remember<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
	if (!map.has(key) && map.size >= limit) {
		const oldest = map.keys().next().value;
		if (oldest !== undefined) map.delete(oldest);
	}
	map.set(key, value);
}
