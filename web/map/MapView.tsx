import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { type Ref, useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";

/**
 * 地図（素の Leaflet を React の ref で包んだもの）。
 *   - ピンをマーカーで出す。マーカーにはピン名が出る。選択中のピンはアクセント色、それ以外は濃いグレー
 *   - マーカーを押すと onSelectPin
 *   - onMapClick があれば、地図を押した場所（緯度経度）を渡す
 *   - draft があれば、そこに「仮のピン」（点線の枠）を出す（ピンを立てる前の場所）
 *   - 地図の移動（flyTo・ピン全体に合わせる）は ref から呼ぶ
 */

export type MapPin = { pin_id: string; title: string; latitude: number; longitude: number };
export type LatLng = { lat: number; lng: number };

export type MapHandle = {
	// その場所へ動かす。offsetY を渡すと、その分だけ上にずらした位置に来る（スマホのシートで隠れないように）
	flyTo: (p: LatLng, opts?: { zoom?: number; offsetY?: number }) => void;
	// ピンが全部入るように合わせる（0 件なら日本全体）
	fitPins: (pins: MapPin[]) => void;
	// 表示の大きさが変わったあとに呼ぶ（Leaflet は見えていない間の大きさを測れない）
	invalidateSize: () => void;
	// 今の表示（ピン登録の画面を同じ位置で開くため）
	getView: () => MapViewState;
};

export type MapViewState = { lat: number; lng: number; zoom: number };

type Props = {
	pins: MapPin[];
	selectedId?: string | null;
	onSelectPin?: (pinId: string) => void;
	onMapClick?: (p: LatLng) => void;
	draft?: (LatLng & { label?: string }) | null;
	// ドラッグで仮のピンを動かしたとき
	onDraftMove?: (p: LatLng) => void;
	className?: string;
	// 最初に表示する場所（なければ日本全体）
	initialView?: MapViewState;
	ref?: Ref<MapHandle>;
};

export const JAPAN = { center: [36.5, 137.5] as L.LatLngTuple, zoom: 5 };

// マーカーの見た目。名前はユーザーが入れた文字なので textContent で入れる（innerHTML に混ぜない）
function pinIcon(title: string, selected: boolean): L.DivIcon {
	const root = document.createElement("div");
	root.className = selected ? "gm-marker selected" : "gm-marker";
	const dot = document.createElement("span");
	dot.className = "gm-marker-dot";
	const label = document.createElement("span");
	label.className = "gm-marker-label";
	label.textContent = title;
	root.append(dot, label);
	return L.divIcon({ html: root, className: "gm-marker-wrap", iconSize: [22, 22], iconAnchor: [11, 22] });
}

function draftIcon(label?: string): L.DivIcon {
	const root = document.createElement("div");
	root.className = "gm-marker draft";
	const dot = document.createElement("span");
	dot.className = "gm-marker-dot";
	root.append(dot);
	if (label) {
		const l = document.createElement("span");
		l.className = "gm-marker-label";
		l.textContent = label;
		root.append(l);
	}
	return L.divIcon({ html: root, className: "gm-marker-wrap", iconSize: [22, 22], iconAnchor: [11, 22] });
}

export function MapView({ pins, selectedId = null, onSelectPin, onMapClick, draft = null, onDraftMove, className, initialView, ref }: Props) {
	const boxRef = useRef<HTMLDivElement>(null);
	const mapRef = useRef<L.Map | null>(null);
	const layerRef = useRef<L.LayerGroup | null>(null);
	const markersRef = useRef(new Map<string, { marker: L.Marker; title: string }>());
	const draftRef = useRef<L.Marker | null>(null);
	// Leaflet のイベントから最新の関数を呼ぶため（Leaflet に登録し直さなくていいように）
	const selectPin = useEffectEvent((pinId: string) => onSelectPin?.(pinId));
	const mapClick = useEffectEvent((p: LatLng) => onMapClick?.(p));
	const draftMove = useEffectEvent((p: LatLng) => onDraftMove?.(p));
	// 最初に表示する場所は、地図を作るときに 1 回だけ使う（あとから変わっても動かさない）
	const [firstView] = useState(initialView);

	// 地図を作る（1 回だけ。StrictMode で 2 回走っても片付けてから作り直す）
	useEffect(() => {
		const map = L.map(boxRef.current!, { zoomControl: true });
		if (firstView) map.setView([firstView.lat, firstView.lng], firstView.zoom);
		else map.setView(JAPAN.center, JAPAN.zoom);
		// OSM 公式タイル。帰属表記（© OpenStreetMap contributors）は右下に常に出す（タイル利用規約）
		L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
			maxZoom: 19,
			attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
		}).addTo(map);
		layerRef.current = L.layerGroup().addTo(map);
		// クリック（タップ）と、長押し（スマホでは長押しで contextmenu が来る）
		const onPick = (e: L.LeafletMouseEvent) => {
			const { lat, lng } = e.latlng.wrap(); // 横に回したときの 180 度を超えた経度を戻す
			mapClick({ lat, lng });
		};
		map.on("click", onPick);
		map.on("contextmenu", onPick);
		mapRef.current = map;
		// 親の大きさが変わったら測り直す（パネルの開け閉め・画面の回転など）
		const observer = new ResizeObserver(() => map.invalidateSize());
		observer.observe(boxRef.current!);
		const markers = markersRef.current;
		return () => {
			observer.disconnect();
			map.remove();
			mapRef.current = null;
			layerRef.current = null;
			markers.clear();
			draftRef.current = null;
		};
	}, [firstView]);

	// ピンが変わったらマーカーを作り直す。ここでは全部「選んでいない」見た目で作り、
	// 選択中のピンの見た目は下の effect（pins が変わったときも走る）で付ける。
	// ここで selectedId を見ると、選ぶたびに全部作り直すことになる
	useEffect(() => {
		const layer = layerRef.current!;
		layer.clearLayers();
		markersRef.current.clear();
		for (const pin of pins) {
			const marker = L.marker([pin.latitude, pin.longitude], {
				icon: pinIcon(pin.title, false),
				title: pin.title,
				zIndexOffset: 0,
				keyboard: true,
			}).on("click", () => selectPin(pin.pin_id));
			marker.addTo(layer);
			markersRef.current.set(pin.pin_id, { marker, title: pin.title });
		}
	}, [pins]);

	// 選択中のピンだけ見た目を変える（マーカーを作り直したあとも）
	const prevSelected = useRef<string | null>(null);
	useEffect(() => {
		for (const id of [prevSelected.current, selectedId]) {
			if (!id) continue;
			const m = markersRef.current.get(id);
			if (!m) continue;
			const on = id === selectedId;
			m.marker.setIcon(pinIcon(m.title, on));
			m.marker.setZIndexOffset(on ? 1000 : 0);
		}
		prevSelected.current = selectedId;
	}, [selectedId, pins]);

	// 仮のピン。draft は親が描くたびに作り直すことがあるので、中の値（緯度・経度・名前）で見る
	const draftLat = draft?.lat;
	const draftLng = draft?.lng;
	const draftLabel = draft?.label;
	const draggable = Boolean(onDraftMove);
	useEffect(() => {
		const map = mapRef.current!;
		draftRef.current?.remove();
		draftRef.current = null;
		if (draftLat === undefined || draftLng === undefined) return;
		const marker = L.marker([draftLat, draftLng], {
			icon: draftIcon(draftLabel),
			draggable,
			zIndexOffset: 2000,
		}).addTo(map);
		marker.on("dragend", () => {
			const { lat, lng } = marker.getLatLng().wrap();
			draftMove({ lat, lng });
		});
		draftRef.current = marker;
	}, [draftLat, draftLng, draftLabel, draggable]);

	useImperativeHandle(
		ref,
		() => ({
			flyTo(p, opts = {}) {
				const map = mapRef.current;
				if (!map) return;
				const zoom = opts.zoom ?? Math.max(map.getZoom(), 14);
				let target = L.latLng(p.lat, p.lng);
				if (opts.offsetY) {
					// 目的地を画面の真ん中より offsetY だけ上に出したい → 中心はその分だけ下にずらす
					const pt = map.project(target, zoom).add([0, opts.offsetY]);
					target = map.unproject(pt, zoom);
				}
				map.flyTo(target, zoom, { duration: 0.6 });
			},
			fitPins(list) {
				const map = mapRef.current;
				if (!map) return;
				if (list.length === 0) map.setView(JAPAN.center, JAPAN.zoom);
				else map.fitBounds(L.latLngBounds(list.map((p) => [p.latitude, p.longitude])), { padding: [48, 48], maxZoom: 15 });
			},
			invalidateSize() {
				mapRef.current?.invalidateSize();
			},
			getView() {
				const map = mapRef.current;
				if (!map) return { lat: JAPAN.center[0], lng: JAPAN.center[1], zoom: JAPAN.zoom };
				const c = map.getCenter().wrap();
				return { lat: c.lat, lng: c.lng, zoom: map.getZoom() };
			},
		}),
		[],
	);

	return <div ref={boxRef} className={className ?? "map"} />;
}
