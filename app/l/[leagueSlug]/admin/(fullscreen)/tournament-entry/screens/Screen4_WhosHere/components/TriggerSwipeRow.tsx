"use client";

import React from "react";
import { Minus, Plus, Loader2, Zap } from "lucide-react";
import styles from "./TriggerRow.module.css";

interface TriggerSwipeRowProps {
  trigger: {
    id: number;
    name: string;
    points: number;
    icon: string | null;
    description: string | null;
  };
  quantity: number;
  isSaving: boolean;
  onQuantityChange: (newQuantity: number) => void;
}

export function TriggerSwipeRow({
  trigger,
  quantity,
  isSaving,
  onQuantityChange,
}: TriggerSwipeRowProps) {
  const handleDecrement = () => {
    if (quantity > 0) {
      onQuantityChange(quantity - 1);
    }
  };

  const handleIncrement = () => {
    onQuantityChange(quantity + 1);
  };

  return (
    <div className={`${styles.row} ${quantity > 0 ? styles.active : ""}`}>
      {/* Minus button - only show if quantity > 0 */}
      <div className={styles.minusWrapper}>
        {quantity > 0 && (
          <button
            onClick={handleDecrement}
            disabled={isSaving}
            className={styles.minusButton}
          >
            <Minus size={18} />
          </button>
        )}
      </div>

      {/* Trigger info - stacked vertically */}
      <div className={styles.triggerInfo}>
        <span className={styles.icon}>
          {trigger.icon ? trigger.icon : <Zap size={54} />}
        </span>
        <span className={styles.name}>
          {trigger.name}
          {quantity > 0 && <span className={styles.quantity}> ×{quantity}</span>}
        </span>
        <span className={styles.points}>+{trigger.points} pts</span>
      </div>

      {/* Plus button */}
      <button
        onClick={handleIncrement}
        disabled={isSaving}
        className={styles.plusButton}
      >
        {isSaving ? (
          <Loader2 size={18} className="animate-spin" />
        ) : (
          <Plus size={18} />
        )}
      </button>
    </div>
  );
}
