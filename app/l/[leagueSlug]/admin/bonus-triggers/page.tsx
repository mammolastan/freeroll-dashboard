// app/l/[leagueSlug]/admin/bonus-triggers/page.tsx

"use client";

import { useState, useEffect, useCallback } from "react";
import { useParams } from "next/navigation";
import { Plus, Trash2, X, Check, Zap, Edit2, RotateCcw } from "lucide-react";

interface BonusTrigger {
  id: number;
  name: string;
  points: number;
  description: string | null;
  icon: string | null;
  isActive: boolean;
  isSystemDefault: boolean;
  isOverride: boolean;
  createdAt: string;
  updatedAt: string;
}

export default function BonusTriggersAdminPage() {
  const { leagueSlug } = useParams();
  const [triggers, setTriggers] = useState<BonusTrigger[]>([]);
  const [loading, setLoading] = useState(true);
  const [featureEnabled, setFeatureEnabled] = useState<boolean | null>(null);
  const [savingFeature, setSavingFeature] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTrigger, setEditingTrigger] = useState<BonusTrigger | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);

  // Form state
  const [formData, setFormData] = useState({
    name: "",
    points: "",
    description: "",
    icon: "",
    isActive: true,
  });

  // Toast state
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error";
  } | null>(null);

  const showToast = (message: string, type: "success" | "error") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  // Fetch feature enabled status
  const fetchFeatureStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/${leagueSlug}/admin/config`);
      if (res.ok) {
        const data = await res.json();
        setFeatureEnabled(data.config?.bonusPointsEnabled ?? false);
      }
    } catch (error) {
      console.error("Error fetching feature status:", error);
    }
  }, [leagueSlug]);

  const toggleFeature = async () => {
    setSavingFeature(true);
    try {
      const res = await fetch(`/api/${leagueSlug}/admin/config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bonusPointsEnabled: !featureEnabled }),
      });

      if (res.ok) {
        setFeatureEnabled(!featureEnabled);
        showToast(
          featureEnabled ? "Bonus triggers disabled" : "Bonus triggers enabled",
          "success"
        );
      } else {
        showToast("Failed to update setting", "error");
      }
    } catch (error) {
      console.error("Error toggling feature:", error);
      showToast("Failed to update setting", "error");
    } finally {
      setSavingFeature(false);
    }
  };

  const fetchTriggers = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/${leagueSlug}/admin/bonus-triggers?includeInactive=true`
      );
      if (!res.ok) throw new Error("Failed to fetch triggers");
      const data = await res.json();
      setTriggers(data.triggers);
    } catch (error) {
      console.error("Error fetching triggers:", error);
      showToast("Failed to load bonus triggers", "error");
    } finally {
      setLoading(false);
    }
  }, [leagueSlug]);

  useEffect(() => {
    fetchFeatureStatus();
    fetchTriggers();
  }, [fetchFeatureStatus, fetchTriggers]);

  const resetForm = () => {
    setFormData({
      name: "",
      points: "",
      description: "",
      icon: "",
      isActive: true,
    });
  };

  const openCreateModal = () => {
    resetForm();
    setEditingTrigger(null);
    setModalOpen(true);
  };

  const openEditModal = (trigger: BonusTrigger) => {
    setEditingTrigger(trigger);
    setFormData({
      name: trigger.name,
      points: trigger.points.toString(),
      description: trigger.description || "",
      icon: trigger.icon || "",
      isActive: trigger.isActive,
    });
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingTrigger(null);
    resetForm();
  };

  const handleSave = async () => {
    if (!formData.name.trim()) {
      showToast("Name is required", "error");
      return;
    }

    const pointsNum = parseInt(formData.points);
    if (isNaN(pointsNum) || pointsNum < 0) {
      showToast("Points must be a non-negative number", "error");
      return;
    }

    setSaving(true);
    const url = editingTrigger
      ? `/api/${leagueSlug}/admin/bonus-triggers/${editingTrigger.id}`
      : `/api/${leagueSlug}/admin/bonus-triggers`;
    const method = editingTrigger ? "PUT" : "POST";

    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: formData.name.trim(),
          points: pointsNum,
          description: formData.description.trim() || null,
          icon: formData.icon.trim() || null,
          isActive: formData.isActive,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const wasDefault = editingTrigger?.isSystemDefault && !editingTrigger?.isOverride;
        closeModal();
        fetchTriggers();
        if (wasDefault && data.trigger?.isOverride) {
          showToast("Customized version created", "success");
        } else {
          showToast(
            editingTrigger ? "Trigger updated" : "Trigger created",
            "success"
          );
        }
      } else {
        const err = await res.json();
        showToast(err.error || "Failed to save trigger", "error");
      }
    } catch (error) {
      console.error("Error saving trigger:", error);
      showToast("Failed to save trigger", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async (trigger: BonusTrigger) => {
    try {
      const res = await fetch(
        `/api/${leagueSlug}/admin/bonus-triggers/${trigger.id}`,
        {
          method: "DELETE",
        }
      );

      if (res.ok) {
        const data = await res.json();
        fetchTriggers();
        if (data.revertedToDefault) {
          showToast("Reset to system default", "success");
        } else {
          showToast("Trigger deactivated", "success");
        }
        setDeleteConfirm(null);
      } else {
        const err = await res.json();
        showToast(err.error || "Failed to deactivate trigger", "error");
        setDeleteConfirm(null);
      }
    } catch (error) {
      console.error("Error deactivating trigger:", error);
      showToast("Failed to deactivate trigger", "error");
      setDeleteConfirm(null);
    }
  };

  const handleToggleActive = async (trigger: BonusTrigger) => {
    // Optimistic update
    setTriggers((prev) =>
      prev.map((t) =>
        t.id === trigger.id ? { ...t, isActive: !t.isActive } : t
      )
    );

    try {
      const res = await fetch(
        `/api/${leagueSlug}/admin/bonus-triggers/${trigger.id}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: !trigger.isActive }),
        }
      );

      if (!res.ok) {
        // Revert on error
        setTriggers((prev) =>
          prev.map((t) =>
            t.id === trigger.id ? { ...t, isActive: trigger.isActive } : t
          )
        );
        const err = await res.json();
        showToast(err.error || "Failed to update trigger", "error");
      } else {
        showToast(
          trigger.isActive ? "Trigger deactivated" : "Trigger activated",
          "success"
        );
      }
    } catch (error) {
      console.error("Error updating trigger:", error);
      setTriggers((prev) =>
        prev.map((t) =>
          t.id === trigger.id ? { ...t, isActive: trigger.isActive } : t
        )
      );
      showToast("Failed to update trigger", "error");
    }
  };

  // Separate active and inactive triggers
  const activeTriggers = triggers.filter((t) => t.isActive);
  const inactiveTriggers = triggers.filter((t) => !t.isActive);

  if (loading) {
    return (
      <div className="max-w-3xl">
        <h2 className="text-xl font-bold text-white mb-1">Bonus Triggers</h2>
        <p className="text-white/40 text-sm mb-8">
          Define trigger types that can be assigned during tournaments
        </p>

        <div className="bg-white/5 border border-white/10 rounded-xl p-8 text-center">
          <p className="text-white/40 text-sm">Loading triggers...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl">
      {/* Toast notification */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-2 rounded-lg shadow-lg text-white ${
            toast.type === "success" ? "bg-green-600" : "bg-red-600"
          }`}
        >
          {toast.message}
        </div>
      )}

      {/* Feature Toggle */}
      <div className="bg-white/5 border border-white/10 rounded-xl p-5 mb-6">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-white font-medium">Enable Bonus Triggers</h3>
            <p className="text-white/40 text-sm mt-1">
              When enabled, tournament directors can assign bonus triggers to players during games.
              Bonus points will be included in rankings and player stats.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={featureEnabled ?? false}
            onClick={toggleFeature}
            disabled={savingFeature || featureEnabled === null}
            className={`relative shrink-0 w-12 h-7 rounded-full transition-colors outline-none focus:outline-none disabled:opacity-50 ${
              featureEnabled ? "bg-cyan-600" : "bg-white/20"
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-5 h-5 bg-white rounded-full transition-transform ${
                featureEnabled ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-xl font-bold text-white mb-1">Bonus Triggers</h2>
          <p className="text-white/40 text-sm">
            Define trigger types that can be assigned during tournaments.
            <br />
            Tournament directors can assign these to players for bonus points.
          </p>
        </div>
        <button
          onClick={openCreateModal}
          disabled={!featureEnabled}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-white text-sm rounded-lg transition-colors ${
            featureEnabled
              ? "bg-cyan-600 hover:bg-cyan-700"
              : "bg-white/10 cursor-not-allowed"
          }`}
        >
          <Plus size={16} />
          Add Trigger
        </button>
      </div>

      {/* Active Triggers */}
      <div className="bg-white/5 border border-white/10 rounded-xl overflow-hidden mb-4">
        <div className="px-4 py-3 border-b border-white/10">
          <h3 className="text-sm font-medium text-white/70 uppercase tracking-wider">
            Active Triggers ({activeTriggers.length})
          </h3>
        </div>
        <div className="divide-y divide-white/5">
          {activeTriggers.length === 0 ? (
            <p className="px-4 py-6 text-white/40 text-center text-sm">
              No active triggers. Click &quot;Add Trigger&quot; to create one.
            </p>
          ) : (
            activeTriggers.map((trigger, index) => (
              <TriggerRow
                key={trigger.id}
                trigger={trigger}
                index={index}
                onEdit={() => openEditModal(trigger)}
                onToggleActive={() => handleToggleActive(trigger)}
                onDeactivate={() => setDeleteConfirm(trigger.id)}
                deleteConfirm={deleteConfirm === trigger.id}
                onConfirmDeactivate={() => handleDeactivate(trigger)}
                onCancelDeactivate={() => setDeleteConfirm(null)}
              />
            ))
          )}
        </div>
      </div>

      {/* Inactive Triggers */}
      {inactiveTriggers.length > 0 && (
        <div className="bg-white/5 border border-white/10 rounded-xl overflow-hidden opacity-70">
          <div className="px-4 py-3 border-b border-white/10">
            <h3 className="text-sm font-medium text-white/50 uppercase tracking-wider">
              Inactive Triggers ({inactiveTriggers.length})
            </h3>
          </div>
          <div className="divide-y divide-white/5">
            {inactiveTriggers.map((trigger, index) => (
              <TriggerRow
                key={trigger.id}
                trigger={trigger}
                index={index}
                onEdit={() => openEditModal(trigger)}
                onToggleActive={() => handleToggleActive(trigger)}
                onDeactivate={() => setDeleteConfirm(trigger.id)}
                deleteConfirm={deleteConfirm === trigger.id}
                onConfirmDeactivate={() => handleDeactivate(trigger)}
                onCancelDeactivate={() => setDeleteConfirm(null)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Create/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className="bg-zinc-900 border border-white/10 rounded-xl w-full max-w-md flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 flex-shrink-0">
              <h3 className="text-lg font-semibold text-white">
                {editingTrigger ? "Edit Trigger" : "Add Trigger"}
              </h3>
              <button
                onClick={closeModal}
                className="p-1 text-white/40 hover:text-white hover:bg-white/10 rounded transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Name */}
              <div>
                <label className="block text-sm font-medium text-white/70 mb-1.5">
                  Name *
                </label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) =>
                    setFormData({ ...formData, name: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-cyan-500"
                  placeholder="e.g., Bounty Chip"
                />
              </div>

              {/* Points */}
              <div>
                <label className="block text-sm font-medium text-white/70 mb-1.5">
                  Points *
                </label>
                <input
                  type="number"
                  min="0"
                  value={formData.points}
                  onChange={(e) =>
                    setFormData({ ...formData, points: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-cyan-500"
                  placeholder="e.g., 500"
                />
                <p className="text-white/40 text-xs mt-1">
                  Points awarded per trigger assigned to a player.
                </p>
              </div>

              {/* Description */}
              <div>
                <label className="block text-sm font-medium text-white/70 mb-1.5">
                  Description
                </label>
                <textarea
                  value={formData.description}
                  onChange={(e) =>
                    setFormData({ ...formData, description: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-cyan-500 resize-none"
                  rows={2}
                  placeholder="Optional description for this trigger type"
                />
              </div>

              {/* Icon */}
              <div>
                <label className="block text-sm font-medium text-white/70 mb-1.5">
                  Icon (Emoji)
                </label>
                <input
                  type="text"
                  value={formData.icon}
                  onChange={(e) =>
                    setFormData({ ...formData, icon: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-cyan-500"
                  placeholder="e.g., coins"
                />
                <p className="text-white/40 text-xs mt-1">
                  Optional icon to display with this trigger.
                </p>
              </div>

              {/* Active Toggle */}
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-white/70">
                  Active
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setFormData({ ...formData, isActive: !formData.isActive })
                  }
                  className={`relative w-10 h-6 rounded-full transition-colors ${
                    formData.isActive ? "bg-cyan-600" : "bg-white/20"
                  }`}
                  role="switch"
                  aria-checked={formData.isActive}
                >
                  <span
                    className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full transition-transform ${
                      formData.isActive ? "translate-x-4" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              {/* Buttons */}
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="flex-1 px-4 py-2 bg-cyan-600 text-white rounded-lg hover:bg-cyan-700 disabled:opacity-50 transition-colors"
                >
                  {saving
                    ? "Saving..."
                    : editingTrigger
                      ? "Save Changes"
                      : "Add Trigger"}
                </button>
                <button
                  type="button"
                  onClick={closeModal}
                  className="flex-1 px-4 py-2 bg-white/10 text-white rounded-lg hover:bg-white/20 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Trigger Row Component
function TriggerRow({
  trigger,
  index,
  onEdit,
  onToggleActive,
  onDeactivate,
  deleteConfirm,
  onConfirmDeactivate,
  onCancelDeactivate,
}: {
  trigger: BonusTrigger;
  index: number;
  onEdit: () => void;
  onToggleActive: () => void;
  onDeactivate: () => void;
  deleteConfirm: boolean;
  onConfirmDeactivate: () => void;
  onCancelDeactivate: () => void;
}) {
  const rowBg = index % 2 === 0 ? "bg-white/[0.02]" : "";

  // System default without override - show delete as disabled
  const isUnmodifiedDefault = trigger.isSystemDefault && !trigger.isOverride;
  // Override of a system default - show reset option instead of delete
  const isOverride = trigger.isOverride;

  return (
    <div
      onClick={onEdit}
      className={`px-4 py-3 flex items-center justify-between gap-4 cursor-pointer hover:bg-white/5 transition-colors ${rowBg}`}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          {trigger.icon ? (
            <span className="text-lg flex-shrink-0">{trigger.icon}</span>
          ) : (
            <Zap size={16} className="text-yellow-400 flex-shrink-0" />
          )}
          <span className="text-white font-medium truncate">{trigger.name}</span>
          <span className="px-2 py-0.5 bg-cyan-500/20 text-cyan-400 text-xs rounded font-mono">
            +{trigger.points} pts
          </span>
          {!trigger.isActive && (
            <span className="px-2 py-0.5 bg-white/10 text-white/50 text-xs rounded">
              Inactive
            </span>
          )}
        </div>
        {trigger.description && (
          <p className="text-white/40 text-sm mt-1 truncate">
            {trigger.description}
          </p>
        )}
      </div>
      <div
        className="flex items-center gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        {deleteConfirm ? (
          <>
            <span className="text-red-400 text-sm mr-2">
              {isOverride ? "Reset to default?" : "Deactivate?"}
            </span>
            <button
              onClick={onConfirmDeactivate}
              className="p-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/20 rounded transition-colors"
              title={isOverride ? "Confirm reset" : "Confirm deactivate"}
            >
              <Check size={16} />
            </button>
            <button
              onClick={onCancelDeactivate}
              className="p-1.5 text-white/40 hover:text-white hover:bg-white/10 rounded transition-colors"
              title="Cancel"
            >
              <X size={16} />
            </button>
          </>
        ) : (
          <>
            <button
              onClick={onEdit}
              className="p-1.5 text-white/40 hover:text-white hover:bg-white/10 rounded transition-colors"
              title="Edit trigger"
            >
              <Edit2 size={16} />
            </button>
            {trigger.isActive && !isUnmodifiedDefault && (
              <button
                onClick={onDeactivate}
                className="p-1.5 text-white/40 hover:text-red-400 hover:bg-red-500/10 rounded transition-colors"
                title={isOverride ? "Reset to default" : "Deactivate trigger"}
              >
                {isOverride ? <RotateCcw size={16} /> : <Trash2 size={16} />}
              </button>
            )}
            <button
              onClick={onToggleActive}
              className={`relative w-10 h-6 rounded-full transition-colors ${
                trigger.isActive ? "bg-cyan-600" : "bg-white/20"
              }`}
              role="switch"
              aria-checked={trigger.isActive}
              title={trigger.isActive ? "Deactivate" : "Activate"}
            >
              <span
                className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full transition-transform ${
                  trigger.isActive ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
