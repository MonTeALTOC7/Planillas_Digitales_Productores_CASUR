import React from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type Announcements, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { restrictToVerticalAxis, restrictToFirstScrollableAncestor } from '@dnd-kit/modifiers';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';

/**
 * Reordenamiento libre de renglones con ratón, pantalla táctil y teclado.
 * Teclado: enfoque el controlador, Espacio para tomar, ↑/↓ para mover, Espacio para soltar, Esc para cancelar.
 */
export function SortableArea({ ids, onMove, disabled, children }: { ids: string[]; onMove: (from: number, to: number) => void; disabled?: boolean; children: React.ReactNode }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const pos = (id: string | number) => ids.indexOf(String(id)) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Renglón ${pos(active.id)} tomado. Use las flechas arriba y abajo para moverlo y Espacio para soltarlo.`,
    onDragOver: ({ active, over }) => (over ? `Renglón ${pos(active.id)} sobre la posición ${pos(over.id)}.` : `Renglón ${pos(active.id)} fuera de la lista.`),
    onDragEnd: ({ active, over }) => (over ? `Renglón ${pos(active.id)} soltado en la posición ${pos(over.id)}.` : `Renglón ${pos(active.id)} soltado.`),
    onDragCancel: ({ active }) => `Movimiento cancelado. El renglón ${pos(active.id)} vuelve a su lugar.`,
  };
  const end = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from >= 0 && to >= 0) onMove(from, to);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
      onDragEnd={end}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: 'Para reordenar, presione Espacio para tomar el renglón, use las flechas para moverlo y Espacio para soltarlo. Esc cancela.' },
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

export type HandleBinding = { activatorRef: (el: HTMLElement | null) => void; props: Record<string, any>; disabled?: boolean };

/** Controlador visual de arrastre (accesible con teclado). */
export function DragHandle({ h, label }: { h: HandleBinding; label: string }) {
  return (
    <button type="button" ref={h.activatorRef} className="drag-handle" aria-label={label} title="Arrastrar para reordenar" disabled={h.disabled} {...h.props}>
      <GripVertical size={16} />
    </button>
  );
}

/** Elemento ordenable. `children` recibe el enlace del controlador para pasarlo a <DragHandle>. */
export function SortableItem({
  id,
  as,
  className,
  disabled,
  children,
}: {
  id: string;
  as: 'tr' | 'div';
  className?: string;
  disabled?: boolean;
  children: (h: HandleBinding) => React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const style: React.CSSProperties = { transform: CSS.Translate.toString(transform), transition };
  const Tag = as as any;
  return (
    <Tag ref={setNodeRef} style={style} className={`${className || ''} ${isDragging ? 'dragging' : ''}`} data-uid={id}>
      {children({ activatorRef: setActivatorNodeRef, props: { ...attributes, ...listeners }, disabled })}
    </Tag>
  );
}
