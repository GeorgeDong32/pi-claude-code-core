
export type CompactionOrigin = "boundary-draft";

export interface CompactionSeamInfo {
	origin: CompactionOrigin;
	entryId?: string;
	midRun: boolean;
	tokensBefore?: number;
	summaryChars: number;
}

export interface CompactionSubscriber {
	before?: (info: CompactionSeamInfo) => void;
	after?: (info: CompactionSeamInfo) => void;
}

/** A module that owns on-disk state the compaction ledger summarizes registers
 * a provider here, so compaction never reads another module's files itself.
 * The view is plain data so lib can own its shape without importing the
 * owning module's record types. */
export interface CompactionGoalLedgerView {
	goalsById: ReadonlyMap<string, unknown>;
	focusedGoalId: string | null;
	ledgerEvents: readonly unknown[];
}

export type CompactionLedgerProvider = (ctx: { cwd: string }) => CompactionGoalLedgerView | undefined;

const ledgerProviders = new Map<string, CompactionLedgerProvider>();

export function registerCompactionLedgerProvider(name: string, provider: CompactionLedgerProvider): () => void {
	ledgerProviders.set(name, provider);
	return () => {
		if (ledgerProviders.get(name) === provider) ledgerProviders.delete(name);
	};
}

export function compactionLedgerProvider(name: string): CompactionLedgerProvider | undefined {
	return ledgerProviders.get(name);
}

interface RegisteredSubscriber {
	id: number;
	subscriber: CompactionSubscriber;
}

let nextSubscriberId = 1;
let subscribers: RegisteredSubscriber[] = [];
const deliveredAfterEntryIds = new Set<string>();

export function registerCompactionSubscriber(subscriber: CompactionSubscriber): () => void {
	const entry: RegisteredSubscriber = { id: nextSubscriberId++, subscriber };
	subscribers.push(entry);
	return () => {
		subscribers = subscribers.filter((candidate) => candidate.id !== entry.id);
	};
}

export function notifyBefore(info: CompactionSeamInfo): void {
	for (const { subscriber } of subscribers) {
		try {
			subscriber.before?.(info);
		} catch {
		}
	}
}

export function notifyAfter(info: CompactionSeamInfo): void {
	if (info.entryId !== undefined) {
		if (deliveredAfterEntryIds.has(info.entryId)) return;
		deliveredAfterEntryIds.add(info.entryId);
	}
	for (const { subscriber } of subscribers) {
		try {
			subscriber.after?.(info);
		} catch {
		}
	}
}

export function resetCompactionSeam(): void {
	subscribers = [];
	ledgerProviders.clear();
	deliveredAfterEntryIds.clear();
}
