import {
	DndContext,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import {
	SortableContext,
	arrayMove,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState } from "react";
import type { ReactNode } from "react";
import { Link, NavLink, useParams } from "react-router";
import type { ListItem, ListView, Lists, Member } from "../../shared/api.ts";
import { NOTE_MAX } from "../../shared/api.ts";
import { api, send } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { ItemPicker, ItemRow, Sheet, itemKey, itemLabel } from "../components/items.tsx";
import { Button, Card, ErrorNote, Heading, Spinner, inputClass } from "../components/ui.tsx";
import { profilePath } from "../components/watch.tsx";
import { useApi } from "../useApi.ts";

const tab = ({ isActive }: { isActive: boolean }) =>
	`rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-panel-2 text-white" : "text-muted hover:text-white"}`;

export function ListTabs({ members }: { members: Array<Member> }) {
	const { me } = useAuth();
	const mine = members.find((m) => m.id === me?.id);
	return (
		<nav
			aria-label="Lists"
			className="-mx-4 mb-4 flex items-center gap-1 overflow-x-auto px-4 whitespace-nowrap sm:mx-0 sm:flex-wrap sm:px-0"
		>
			<NavLink to="/lists" end className={tab}>
				Queue
			</NavLink>
			<NavLink to="/lists/polls" className={tab}>
				Polls
			</NavLink>
			{mine && (
				<NavLink to={`/lists/${mine.username ?? mine.id}`} className={tab}>
					My list
				</NavLink>
			)}
			{members
				.filter((m) => m.id !== me?.id)
				.map((m) => (
					<NavLink
						key={m.id}
						to={`/lists/${m.username ?? m.id}`}
						className={tab}
						title={`${m.displayName}'s list`}
					>
						<span aria-hidden>{m.emoji}</span>
						<span className="sr-only">{m.displayName}'s list</span>
					</NavLink>
				))}
		</nav>
	);
}

export function GroupQueue() {
	const { data, error, reload } = useApi<Lists>("/lists");
	return (
		<div>
			<Heading sub="What the crew wants to watch next. Anyone can add or reorder.">
				Group queue
			</Heading>
			{data && <ListTabs members={data.members} />}
			<ErrorNote error={error} />
			{data ? (
				<ListEditor
					key={data.group.items.map((i) => i.id).join()}
					list={data.group}
					members={data.members}
					editable
					target="group"
					onChanged={reload}
					empty="The queue is empty. Add something the crew should watch together."
				/>
			) : (
				!error && <Spinner />
			)}
		</div>
	);
}

export function MemberList() {
	const { user = "" } = useParams();
	const { me } = useAuth();
	const { data, error, reload } = useApi<Lists>("/lists");
	const member = data?.members.find(
		(m) => m.username === user.toLowerCase() || String(m.id) === user,
	);
	const list = member ? data?.personal.find((l) => l.ownerId === member.id) : undefined;
	const own = member?.id === me?.id;

	return (
		<div>
			<Heading
				sub={
					own
						? "Your personal watchlist. Everyone can see it."
						: member
							? `What ${member.displayName} wants to watch.`
							: undefined
				}
			>
				{own ? "My watchlist" : member ? `${member.emoji} ${member.displayName}'s list` : "List"}
			</Heading>
			{data && <ListTabs members={data.members} />}
			<ErrorNote error={error} />
			{data && !member && <p className="text-muted">No member called “{user}”.</p>}
			{data && member && list && (
				<ListEditor
					key={`${member.id}:${list.items.map((i) => i.id).join()}`}
					list={list}
					members={data.members}
					editable={own}
					target="mine"
					onChanged={reload}
					empty={
						own ? (
							"Nothing here yet. Add what you want to watch."
						) : (
							<>
								{member.displayName} hasn't added anything yet.{" "}
								<Link to={profilePath(member)} className="text-gold underline">
									See their profile
								</Link>
							</>
						)
					}
				/>
			)}
			{!data && !error && <Spinner />}
		</div>
	);
}

function ListEditor({
	list,
	members,
	editable,
	target,
	onChanged,
	empty,
}: {
	list: ListView;
	members: Array<Member>;
	editable: boolean;
	target: "group" | "mine";
	onChanged: () => void;
	empty: ReactNode;
}) {
	const [ids, setIds] = useState(() => list.items.map((i) => i.id));
	const [adding, setAdding] = useState(false);
	const [menu, setMenu] = useState<ListItem | null>(null);
	const [error, setError] = useState<string | null>(null);
	const byId = new Map(list.items.map((i) => [i.id, i]));
	const items = ids.flatMap((id) => byId.get(id) ?? []);
	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
		useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
	);

	async function run(action: () => Promise<void>) {
		setError(null);
		try {
			await action();
		} catch (error_) {
			setError(error_ instanceof Error ? error_.message : "That didn't work");
		}
		onChanged();
	}

	async function saveOrder(next: Array<number>) {
		const previous = ids;
		setIds(next);
		if (list.id === null) {
			return;
		}
		try {
			await api("PUT", `/lists/${list.id}/order`, { itemIds: next });
		} catch (error_) {
			setIds(previous);
			setError(error_ instanceof Error ? error_.message : "Couldn't save the order");
			onChanged();
		}
	}

	function onDragEnd({ active, over }: DragEndEvent) {
		if (!over || active.id === over.id) {
			return;
		}
		const from = ids.indexOf(Number(active.id));
		const to = ids.indexOf(Number(over.id));
		if (from >= 0 && to >= 0) {
			void saveOrder(arrayMove(ids, from, to));
		}
	}

	const move = (item: ListItem, to: "top" | "bottom") => {
		const rest = ids.filter((id) => id !== item.id);
		void saveOrder(to === "top" ? [item.id, ...rest] : [...rest, item.id]);
		setMenu(null);
	};

	return (
		<div className="space-y-3">
			{editable && (
				<div className="flex flex-wrap items-center gap-2">
					<Button onClick={() => setAdding(true)}>＋ Add</Button>
					{target === "group" && items.length >= 2 && (
						<Link
							to="/lists/polls?new=1"
							className="inline-flex min-h-10 items-center rounded-lg border border-line bg-panel-2 px-4 text-sm font-semibold hover:border-zinc-500"
						>
							🗳️ Start a poll
						</Link>
					)}
					{items.length > 1 && (
						<p className="text-xs text-muted">Drag ⠿ to reorder, or use ⋯ to move.</p>
					)}
				</div>
			)}
			<ErrorNote error={error} />

			{items.length === 0 ? (
				<Card className="text-center text-sm text-muted">{empty}</Card>
			) : (
				<DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
					<SortableContext items={ids} strategy={verticalListSortingStrategy}>
						<ol className="space-y-2">
							{items.map((item, index) => (
								<SortableRow
									key={item.id}
									item={item}
									index={index}
									members={members}
									editable={editable}
									onMenu={() => setMenu(item)}
								/>
							))}
						</ol>
					</SortableContext>
				</DndContext>
			)}

			{adding && (
				<ItemPicker
					title={target === "group" ? "Add to the queue" : "Add to my list"}
					members={members}
					exclude={new Set(items.map((i) => itemKey(i.item)))}
					onClose={() => setAdding(false)}
					onPick={(item) => {
						setAdding(false);
						void run(() =>
							send("POST", "/lists/items", {
								list: target,
								targetType: item.targetType,
								targetId: item.targetId,
							}),
						);
					}}
				/>
			)}

			{menu && (
				<ItemMenu
					item={menu}
					editable={editable}
					onClose={() => setMenu(null)}
					onMove={(to) => move(menu, to)}
					onSaveNote={(note) => {
						setMenu(null);
						void run(() => send("PATCH", `/lists/items/${menu.id}`, { note }));
					}}
					onRemove={() => {
						setMenu(null);
						void run(() => send("DELETE", `/lists/items/${menu.id}`));
					}}
				/>
			)}
		</div>
	);
}

function SortableRow({
	item,
	index,
	members,
	editable,
	onMenu,
}: {
	item: ListItem;
	index: number;
	members: Array<Member>;
	editable: boolean;
	onMenu: () => void;
}) {
	const {
		attributes,
		listeners,
		setNodeRef,
		setActivatorNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: item.id, disabled: !editable });
	const addedBy = members.find((m) => m.id === item.addedBy);
	return (
		<li
			ref={setNodeRef}
			style={{ transform: CSS.Transform.toString(transform), transition }}
			className={`relative rounded-xl border border-line bg-panel p-2 ${isDragging ? "z-10 opacity-80 shadow-lg ring-2 ring-gold" : ""}`}
		>
			<div className="flex items-center gap-2">
				{editable ? (
					<button
						type="button"
						ref={setActivatorNodeRef}
						{...attributes}
						{...listeners}
						aria-label={`Reorder ${itemLabel(item.item)}`}
						className="flex w-6 shrink-0 cursor-grab touch-none flex-col items-center self-stretch justify-center rounded text-muted hover:bg-panel-2 hover:text-white active:cursor-grabbing"
					>
						<span className="text-xs font-bold text-zinc-500">{index + 1}</span>
						<span aria-hidden>⠿</span>
					</button>
				) : (
					<span className="w-6 shrink-0 text-center text-xs font-bold text-zinc-500">
						{index + 1}
					</span>
				)}
				<div className="min-w-0 flex-1">
					<ItemRow
						item={item.item}
						members={members}
						extra={
							(item.note || addedBy) && (
								<p className="text-xs text-zinc-400">
									{item.note && <span className="italic">“{item.note}”</span>}
									{item.note && addedBy && " · "}
									{addedBy && (
										<span title={`Added by ${addedBy.displayName}`}>
											added by <span aria-hidden>{addedBy.emoji}</span>
											<span className="sr-only">{addedBy.displayName}</span>
										</span>
									)}
								</p>
							)
						}
					>
						<button
							type="button"
							onClick={onMenu}
							aria-label={`Options for ${itemLabel(item.item)}`}
							className="min-h-10 rounded-lg px-3 text-lg text-muted hover:bg-panel-2 hover:text-white"
						>
							⋯
						</button>
					</ItemRow>
				</div>
			</div>
		</li>
	);
}

function ItemMenu({
	item,
	editable,
	onClose,
	onMove,
	onSaveNote,
	onRemove,
}: {
	item: ListItem;
	editable: boolean;
	onClose: () => void;
	onMove: (to: "top" | "bottom") => void;
	onSaveNote: (note: string | null) => void;
	onRemove: () => void;
}) {
	const [note, setNote] = useState(item.note ?? "");
	const key = itemKey(item.item);
	return (
		<Sheet title={itemLabel(item.item)} onClose={onClose}>
			<div className="grid gap-2">
				<Link
					to={`/parties?new=${key}`}
					className="rounded-lg bg-hero px-4 py-2.5 text-center text-sm font-semibold hover:bg-hero-dark"
				>
					🍿 Plan a watch party
				</Link>
				<Link
					to={`/t/${item.item.slug}`}
					className="rounded-lg bg-panel-2 px-4 py-2.5 text-center text-sm font-semibold hover:bg-line"
				>
					Open title page
				</Link>
			</div>
			{editable && (
				<>
					<div className="grid grid-cols-2 gap-2">
						<Button variant="ghost" onClick={() => onMove("top")}>
							⤒ Move to top
						</Button>
						<Button variant="ghost" onClick={() => onMove("bottom")}>
							⤓ Move to bottom
						</Button>
					</div>
					<form
						className="space-y-2"
						onSubmit={(e) => {
							e.preventDefault();
							onSaveNote(note.trim() || null);
						}}
					>
						<label className="block text-sm font-medium" htmlFor="list-note">
							Note
						</label>
						<input
							id="list-note"
							value={note}
							maxLength={NOTE_MAX}
							onChange={(e) => setNote(e.target.value)}
							placeholder="e.g. before the new one comes out"
							className={inputClass}
						/>
						<Button type="submit" variant="ghost" className="w-full">
							Save note
						</Button>
					</form>
					<Button variant="danger" className="w-full" onClick={onRemove}>
						Remove from list
					</Button>
				</>
			)}
		</Sheet>
	);
}
