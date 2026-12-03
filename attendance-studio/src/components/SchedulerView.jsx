import React, { useState, useEffect } from 'react';
import { api } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useConfirm } from '../contexts/ConfirmContext';

const SwipeableNotification = ({ n, formatMode, fmtDate, onDismiss }) => {
    const [isExpanded, setIsExpanded] = useState(false);
    const [startX, setStartX] = useState(null);
    const [offsetX, setOffsetX] = useState(0);

    const handleTouchStart = (e) => setStartX(e.touches[0].clientX);
    const handleTouchMove = (e) => {
        if (startX !== null) {
            const diff = e.touches[0].clientX - startX;
            if (diff > 0) setOffsetX(diff);
        }
    };
    const handleTouchEnd = () => {
        if (offsetX > 100) {
            onDismiss(n.id);
        } else {
            setOffsetX(0);
        }
        setStartX(null);
    };

    const isSuccess = n.status === 'SUCCESS';

    return (
        <div
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onClick={() => setIsExpanded(!isExpanded)}
            className={`notif-card ${isSuccess ? 'notif-success' : 'notif-fail'}`}
            style={{
                marginBottom: '8px',
                padding: '10px 12px',
                cursor: 'pointer',
                transform: `translateX(${offsetX}px)`,
                opacity: Math.max(0, 1 - (offsetX / 200)),
                transition: startX !== null ? 'none' : 'transform 0.25s ease, opacity 0.25s ease',
                position: 'relative',
                borderRadius: '6px'
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 'bold', color: '#fff', fontSize: '0.82rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: isExpanded ? 'normal' : 'nowrap' }}>
                        {n.title}
                    </div>
                    <div style={{ fontSize: '0.62rem', color: '#777', marginTop: '2px' }}>
                        {fmtDate(n.timestamp)} • {n.type?.toUpperCase() || 'SYSTEM'}
                    </div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <span style={{
                        display: 'inline-block',
                        padding: '2px 7px',
                        borderRadius: '3px',
                        fontSize: '0.62rem',
                        fontWeight: 'bold',
                        border: `1px solid ${isSuccess ? 'rgba(0,255,0,0.4)' : 'rgba(255,60,60,0.45)'}`,
                        color: isSuccess ? '#0f0' : '#f55',
                        background: isSuccess ? 'rgba(0,255,0,0.06)' : 'rgba(255,60,60,0.06)'
                    }}>
                        {n.status}
                    </span>
                    <div style={{ fontSize: '0.58rem', color: 'var(--primary)', fontWeight: 'bold', marginTop: '3px' }}>
                        {n.mode ? formatMode(n.mode) : 'AUTO'}
                    </div>
                </div>
            </div>

            {isExpanded && (
                <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                    <div style={{ fontSize: '0.76rem', color: '#ccc', whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: '1.4' }}>
                        {n.details || 'No additional details.'}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '8px' }}>
                        <button
                            className="btn"
                            onClick={(e) => { e.stopPropagation(); onDismiss(n.id); }}
                            style={{ padding: '3px 8px', fontSize: '0.58rem', borderColor: '#555', color: '#999' }}
                        >
                            DISMISS
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

const PillSelect = ({ value, options, onChange }) => (
    <div style={{ display: 'flex', gap: '4px', flex: 1 }}>
        {options.map(o => {
            const active = value === o.value;
            return (
                <button
                    key={o.value}
                    className="btn"
                    style={{
                        flex: 1,
                        padding: '5px 6px',
                        fontSize: '0.62rem',
                        fontWeight: active ? 'bold' : 'normal',
                        borderColor: active ? 'var(--primary)' : 'var(--grid-line)',
                        color: active ? 'var(--primary)' : '#888',
                        background: active ? 'rgba(0, 243, 255, 0.12)' : 'rgba(255,255,255,0.02)'
                    }}
                    onClick={() => onChange(o.value)}
                >
                    {o.label}
                </button>
            );
        })}
    </div>
);

export default function SchedulerView({
    user,
    notifications = [],
    onDismissNotif,
    onClearAllNotifs,
    clearLoading,
    onCancelJob,
    onCancelAutoReg,
    goToTools,
    actionLoading,
    onAutoscan,
    onGlobalRefresh,
    unreadCount,
    onMarkHistoryRead
}) {
    const { showToast } = useToast();
    const { confirm } = useConfirm();
    const [tab, setTab] = useState('auto-jobs');
    const [arLoading, setArLoading] = useState(null);
    const [actionLoadingGlobal, setActionLoadingGlobal] = useState(false);
    const [localConfig, setLocalConfig] = useState({});
    const [editingTarget, setEditingTarget] = useState(null);
    const [notifFilter, setNotifFilter] = useState('all'); // all | success | fail

    // Settings State
    const [userSettings, setUserSettings] = useState({
        notif_enabled: false,
        notif_push_enabled: false,
        notif_autojobs: false,
        notif_daily: false,
        notif_class_awareness: false,
        notif_awareness_time: 30
    });
    const [settingsLoading, setSettingsLoading] = useState(false);
    const [vapidKey, setVapidKey] = useState(null);

    // Global armed strategy state
    const [globalTrigger, setGlobalTrigger] = useState('crowd');
    const [globalAuto, setGlobalAuto] = useState('onetime');

    const subscribeToPush = async (vapidPublic) => {
        if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
        try {
            const reg = await navigator.serviceWorker.register('/sw.js');
            await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: vapidPublic
            });
            return sub.toJSON();
        } catch (e) { console.error("Push Error", e); return null; }
    };

    useEffect(() => {
        if (tab === 'settings' && !vapidKey && !settingsLoading) {
            setSettingsLoading(true);
            api.get(`/settings?matric=${user.matric}`).then(res => {
                if (res.settings) setUserSettings(prev => ({ ...prev, ...res.settings }));
                if (res.vapidPublic) setVapidKey(res.vapidPublic);
            }).catch(e => console.error(e))
              .finally(() => setSettingsLoading(false));
        }
    }, [tab, user.matric, vapidKey, settingsLoading]);

    const handleSettingChange = async (key, val) => {
        const newSettings = { ...userSettings, [key]: val };
        setUserSettings(newSettings);
        try {
            await api.post('/settings', { matric: user.matric, ...newSettings });
            if (key === 'notif_push_enabled' && val && vapidKey) {
                const sub = await subscribeToPush(vapidKey);
                if (sub) {
                    await api.post('/subscribe', { matric: user.matric, subscription: sub });
                    showToast("Push Enabled!", "success");
                } else {
                    showToast("Push permission denied/failed.", "error");
                    const noPush = { ...newSettings, notif_push_enabled: false };
                    setUserSettings(noPush);
                    await api.post('/settings', { matric: user.matric, ...noPush });
                }
            } else if (key === 'notif_push_enabled' && !val) {
                showToast("Push Disabled", "info");
            }
        } catch (e) {
            showToast("Save failed", "error");
            setUserSettings(userSettings);
        }
    };

    useEffect(() => {
        if (tab === 'history' && notifications?.length > 0 && unreadCount > 0 && onMarkHistoryRead) {
            const latest = Math.max(...notifications.map(n => new Date(n.timestamp).getTime()));
            onMarkHistoryRead(latest);
        }
    }, [notifications, tab, unreadCount, onMarkHistoryRead]);

    const handleTabClick = (tabId) => {
        setTab(tabId);
        if (tabId === 'history' && onMarkHistoryRead) {
            onMarkHistoryRead(Date.now());
        }
    };

    const fmtDate = (iso) => {
        const d = new Date(iso);
        return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    };

    const formatMode = (m) => {
        if (!m) return "";
        return m.toUpperCase()
            .replace('TIME_', 'L. MINUTE • ')
            .replace('CROWD_', 'CROWD • ')
            .replace('_ONETIME', ' • ONCE')
            .replace('_PERMANENT', ' • ALWAYS')
            .replace(' •  • ', ' • ');
    };

    const allCourses = user.courses || [];
    const allOrgs = user.following?.map(id => user.organizerDetails?.[id]).filter(Boolean) || [];

    const activeClassJobs = allCourses.filter(c => c.autoscan_active);
    const activeOrgJobs = allOrgs.filter(o => o.autoscan_active);
    const inactiveCourses = allCourses.filter(c => !c.autoscan_active);
    const inactiveOrgs = allOrgs.filter(o => !o.autoscan_active);
    const activeAutoRegJobs = user.auto_register || [];

    const totalArmed = activeClassJobs.length + activeOrgJobs.length + activeAutoRegJobs.length;

    const stopAutoRegister = async (gid, code) => {
        if (!await confirm(`Stop Auto Register for ${code}?`)) return;
        setArLoading(gid);
        try {
            await api.post('/action', { type: 'stop_auto_register', gid: String(gid), matric: user.matric });
            showToast("Auto Register stopped", "success");
            if (onCancelAutoReg) onCancelAutoReg(gid);
        } catch (e) { showToast(e.message, "error"); }
        setArLoading(null);
    };

    const activateGlobalCourses = async () => {
        const modePayload = `${globalTrigger}_${globalAuto}`;
        if (!await confirm(`Arm ${formatMode(modePayload)} for all ${inactiveCourses.length} inactive courses?`)) return;
        setActionLoadingGlobal(true);
        if (onGlobalRefresh) onGlobalRefresh(true, true, modePayload);
        showToast("Arming all classes...", "info");
        Promise.all(
            inactiveCourses.map(c =>
                api.post('/action', { type: 'autoscan', gid: c.gid, matric: user.matric, mode: modePayload, job_type: 'class' }).catch(() => null)
            )
        ).finally(() => {
            setActionLoadingGlobal(false);
            if (onGlobalRefresh) onGlobalRefresh(true, true, modePayload);
            showToast("All classes armed", "success");
        });
    };

    const deactivateGlobalCourses = async () => {
        if (!await confirm(`Disarm autoscan for all ${activeClassJobs.length} armed courses?`)) return;
        setActionLoadingGlobal(true);
        if (onGlobalRefresh) onGlobalRefresh(true, false);
        showToast("Disarming classes...", "info");
        Promise.all(
            activeClassJobs.map(c =>
                api.post('/action', { type: 'cancel_autoscan', gid: c.gid, matric: user.matric }).catch(() => null)
            )
        ).finally(() => {
            setActionLoadingGlobal(false);
            if (onGlobalRefresh) onGlobalRefresh(true, false);
            showToast("Classes stopped", "success");
        });
    };

    const activateGlobalActivities = async () => {
        const modePayload = `${globalTrigger}_${globalAuto}`;
        if (!await confirm(`Arm ${formatMode(modePayload)} for all ${inactiveOrgs.length} inactive hosts?`)) return;
        setActionLoadingGlobal(true);
        if (onGlobalRefresh) onGlobalRefresh(false, true, modePayload);
        showToast("Arming all hosts...", "info");
        Promise.all(
            inactiveOrgs.map(o =>
                api.post('/action', { type: 'autoscan', gid: o.id, matric: user.matric, mode: modePayload, job_type: 'activity' }).catch(() => null)
            )
        ).finally(() => {
            setActionLoadingGlobal(false);
            if (onGlobalRefresh) onGlobalRefresh(false, true, modePayload);
            showToast("All hosts armed", "success");
        });
    };

    const deactivateGlobalActivities = async () => {
        if (!await confirm(`Disarm autoscan for all ${activeOrgJobs.length} armed hosts?`)) return;
        setActionLoadingGlobal(true);
        if (onGlobalRefresh) onGlobalRefresh(false, false);
        showToast("Disarming hosts...", "info");
        Promise.all(
            activeOrgJobs.map(o =>
                api.post('/action', { type: 'cancel_autoscan', gid: o.id, matric: user.matric }).catch(() => null)
            )
        ).finally(() => {
            setActionLoadingGlobal(false);
            if (onGlobalRefresh) onGlobalRefresh(false, false);
            showToast("Hosts stopped", "success");
        });
    };

    const activateSingleAutoscan = async (gid, mode, isOrg) => {
        if (actionLoadingGlobal || actionLoading) return;
        setEditingTarget(null);
        if (onAutoscan) onAutoscan(gid, isOrg, mode);
    };

    const getRowMode = (id) => {
        const cfg = localConfig[id];
        const trig = cfg?.trigger || globalTrigger;
        const auto = cfg?.auto || globalAuto;
        return `${trig}_${auto}`;
    };

    const filteredNotifs = notifications.filter(n => {
        if (notifFilter === 'success') return n.status === 'SUCCESS';
        if (notifFilter === 'fail') return n.status !== 'SUCCESS';
        return true;
    });

    const TABS = [
        { id: 'auto-jobs', label: `COMMAND${totalArmed > 0 ? ` (${totalArmed})` : ''}` },
        { id: 'history', label: 'LOGS' },
        { id: 'settings', label: 'ALERTS' }
    ];

    const renderTargetRow = (item, isOrg) => {
        const id = isOrg ? item.id : item.gid;
        const title = isOrg ? item.name : item.code;
        const subtitle = isOrg
            ? `${(item.activities || []).length} events`
            : (item.name || item.group || '');
        const isEditing = editingTarget === `${isOrg ? 'o' : 'c'}_${id}`;
        const rowMode = getRowMode(id);
        const accentColor = isOrg ? 'var(--accent)' : 'var(--primary)';

        return (
            <div
                key={id}
                style={{
                    padding: '9px 11px',
                    border: `1px solid ${isEditing ? accentColor : 'var(--grid-line)'}`,
                    borderRadius: '5px',
                    background: 'rgba(255,255,255,0.015)',
                    marginBottom: '6px'
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: '140px', flex: '1 1 160px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{
                                width: '6px', height: '6px', borderRadius: '50%',
                                background: isOrg ? 'var(--accent)' : 'var(--primary)', opacity: 0.65, flexShrink: 0
                            }} />
                            <span style={{ fontWeight: 'bold', fontSize: '0.82rem', color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {title}
                            </span>
                        </div>
                        {subtitle && (
                            <div style={{ fontSize: '0.64rem', color: '#777', marginLeft: '12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {subtitle}
                            </div>
                        )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0, marginLeft: 'auto' }}>
                        <button
                            className="btn"
                            title="Customize strategy for this target"
                            onClick={() => setEditingTarget(isEditing ? null : `${isOrg ? 'o' : 'c'}_${id}`)}
                            style={{
                                padding: '4px 7px',
                                fontSize: '0.58rem',
                                borderColor: isEditing ? accentColor : 'rgba(255,255,255,0.12)',
                                color: localConfig[id] ? accentColor : '#888',
                                background: 'transparent'
                            }}
                        >
                            {formatMode(rowMode)} ▾
                        </button>
                        <button
                            className="btn"
                            disabled={actionLoading === `autoscan_${id}`}
                            onClick={() => activateSingleAutoscan(id, rowMode, isOrg)}
                            style={{
                                padding: '4px 10px',
                                fontSize: '0.64rem',
                                fontWeight: 'bold',
                                borderColor: accentColor,
                                color: accentColor,
                                opacity: actionLoading === `autoscan_${id}` ? 0.5 : 1
                            }}
                        >
                            {actionLoading === `autoscan_${id}` ? '...' : 'ARM'}
                        </button>
                    </div>
                </div>

                {isEditing && (
                    <div style={{ display: 'flex', gap: '6px', marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed rgba(255,255,255,0.1)', flexWrap: 'wrap' }}>
                        <PillSelect
                            value={localConfig[id]?.trigger || globalTrigger}
                            onChange={(v) => setLocalConfig(prev => ({ ...prev, [id]: { ...(prev[id] || {}), trigger: v } }))}
                            options={[{ value: 'crowd', label: 'CROWD' }, { value: 'time', label: 'L. MINUTE' }]}
                        />
                        <PillSelect
                            value={localConfig[id]?.auto || globalAuto}
                            onChange={(v) => setLocalConfig(prev => ({ ...prev, [id]: { ...(prev[id] || {}), auto: v } }))}
                            options={[{ value: 'onetime', label: 'ONCE' }, { value: 'permanent', label: 'ALWAYS' }]}
                        />
                    </div>
                )}
            </div>
        );
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: '24px', position: 'relative' }}>
            {/* Top Segmented Control */}
            <div style={{
                display: 'flex', gap: '4px', padding: '4px', marginBottom: '12px',
                border: '1px solid var(--grid-line)', borderRadius: '6px',
                background: 'rgba(10,10,10,0.9)', position: 'sticky', top: 0, zIndex: 10, flexShrink: 0
            }}>
                {TABS.map(t => {
                    const active = tab === t.id;
                    return (
                        <button
                            key={t.id}
                            className="btn"
                            onClick={() => handleTabClick(t.id)}
                            style={{
                                flex: 1,
                                padding: '7px 6px',
                                fontSize: '0.68rem',
                                letterSpacing: '0.8px',
                                fontWeight: active ? 'bold' : 'normal',
                                borderColor: active ? 'var(--primary)' : 'transparent',
                                color: active ? 'var(--primary)' : '#888',
                                background: active ? 'rgba(0, 243, 255, 0.1)' : 'transparent',
                                position: 'relative'
                            }}
                        >
                            {t.label}
                            {t.id === 'history' && unreadCount > 0 && tab !== 'history' && (
                                <span style={{
                                    marginLeft: '5px', background: '#f00', color: '#fff', fontSize: '0.56rem',
                                    borderRadius: '8px', padding: '0 5px', fontWeight: 'bold'
                                }}>
                                    {unreadCount}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>

            {/* ===== COMMAND (AUTO JOBS) TAB ===== */}
            {tab === 'auto-jobs' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>

                    {/* Telemetry Summary Strip */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                        <div style={{ padding: '8px', border: '1px solid var(--grid-line)', borderRadius: '5px', textAlign: 'center', background: totalArmed > 0 ? 'rgba(0,243,255,0.05)' : 'rgba(255,255,255,0.01)' }}>
                            <div style={{ fontSize: '1.05rem', fontWeight: 'bold', color: totalArmed > 0 ? 'var(--primary)' : '#555' }}>
                                {activeClassJobs.length + activeOrgJobs.length}
                            </div>
                            <div style={{ fontSize: '0.56rem', color: '#888', letterSpacing: '0.8px' }}>AUTOSCANS</div>
                        </div>
                        <div style={{ padding: '8px', border: '1px solid var(--grid-line)', borderRadius: '5px', textAlign: 'center', background: activeAutoRegJobs.length > 0 ? 'rgba(0,255,0,0.05)' : 'rgba(255,255,255,0.01)' }}>
                            <div style={{ fontSize: '1.05rem', fontWeight: 'bold', color: activeAutoRegJobs.length > 0 ? '#0f0' : '#555' }}>
                                {activeAutoRegJobs.length}
                            </div>
                            <div style={{ fontSize: '0.56rem', color: '#888', letterSpacing: '0.8px' }}>AUTO-REG</div>
                        </div>
                        <div style={{ padding: '8px', border: '1px solid var(--grid-line)', borderRadius: '5px', textAlign: 'center', background: 'rgba(255,255,255,0.01)' }}>
                            <div style={{ fontSize: '1.05rem', fontWeight: 'bold', color: '#ddd' }}>
                                {allCourses.length}<span style={{ color: '#555' }}>/</span><span style={{ color: 'var(--accent)' }}>{allOrgs.length}</span>
                            </div>
                            <div style={{ fontSize: '0.56rem', color: '#888', letterSpacing: '0.8px' }}>CLASS / HOST</div>
                        </div>
                    </div>

                    {/* Active Queue (Armed Autoscans + Auto-Register) */}
                    {totalArmed > 0 && (
                        <div style={{ padding: '10px', border: '1px solid rgba(0,243,255,0.3)', borderRadius: '6px', background: 'rgba(0,243,255,0.03)' }}>
                            <div style={{ fontSize: '0.68rem', fontWeight: 'bold', color: 'var(--primary)', letterSpacing: '1px', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#0f0', boxShadow: '0 0 6px #0f0' }} />
                                ARMED &amp; MONITORING ({totalArmed})
                            </div>

                            {activeAutoRegJobs.map(job => {
                                const gid = typeof job === 'object' ? job.gid : job;
                                const courseCode = typeof job === 'object' ? job.code : 'GID';
                                const courseName = typeof job === 'object' ? (job.name || job.group) : String(gid);
                                return (
                                    <div key={`ar_${gid}`} style={{ padding: '8px 10px', marginBottom: '6px', borderRadius: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: '1px solid rgba(0,255,0,0.3)', background: 'rgba(0,255,0,0.04)' }}>
                                        <div style={{ minWidth: 0 }}>
                                            <div style={{ fontWeight: 'bold', fontSize: '0.82rem', color: '#0f0' }}>{courseCode} {courseName}</div>
                                            <div style={{ fontSize: '0.6rem', color: '#0f0', opacity: 0.8 }}>COURSEHUB • AUTO REGISTERING</div>
                                        </div>
                                        <button className="btn" disabled={arLoading === gid} style={{ borderColor: '#f55', color: '#f55', fontSize: '0.62rem', padding: '4px 10px' }} onClick={() => stopAutoRegister(gid, courseCode)}>
                                            {arLoading === gid ? '...' : 'STOP'}
                                        </button>
                                    </div>
                                );
                            })}

                            {activeClassJobs.map(c => (
                                <div key={`ac_${c.gid}`} style={{ padding: '8px 10px', marginBottom: '6px', borderRadius: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: '1px solid rgba(0,243,255,0.25)', background: 'rgba(0,0,0,0.35)' }}>
                                    <div style={{ minWidth: 0 }}>
                                        <div style={{ fontWeight: 'bold', fontSize: '0.82rem', color: '#fff' }}>
                                            {c.code} <span style={{ color: '#999', fontWeight: 'normal', fontSize: '0.72rem' }}>{c.group || c.name}</span>
                                        </div>
                                        <div style={{ fontSize: '0.6rem', color: 'var(--primary)', fontWeight: 'bold', marginTop: '2px' }}>
                                            CLASS • {formatMode(c.autoscan_mode)}
                                        </div>
                                    </div>
                                    <button className="btn" disabled={actionLoading === `cancel_autoscan_${c.gid}`} style={{ borderColor: '#f55', color: '#f55', fontSize: '0.62rem', padding: '4px 10px' }} onClick={() => onCancelJob(c.gid, false)}>
                                        {actionLoading === `cancel_autoscan_${c.gid}` ? '...' : 'STOP'}
                                    </button>
                                </div>
                            ))}

                            {activeOrgJobs.map(o => (
                                <div key={`ao_${o.id}`} style={{ padding: '8px 10px', marginBottom: '6px', borderRadius: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: '1px solid rgba(255,158,0,0.25)', background: 'rgba(0,0,0,0.35)' }}>
                                    <div style={{ minWidth: 0 }}>
                                        <div style={{ fontWeight: 'bold', fontSize: '0.82rem', color: '#fff' }}>{o.name}</div>
                                        <div style={{ fontSize: '0.6rem', color: 'var(--accent)', fontWeight: 'bold', marginTop: '2px' }}>
                                            HOST • {formatMode(o.autoscan_mode)}
                                        </div>
                                    </div>
                                    <button className="btn" disabled={actionLoading === `cancel_autoscan_${o.id}`} style={{ borderColor: '#f55', color: '#f55', fontSize: '0.62rem', padding: '4px 10px' }} onClick={() => onCancelJob(o.id, true)}>
                                        {actionLoading === `cancel_autoscan_${o.id}` ? '...' : 'STOP'}
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Strategy & Batch Controls */}
                    <div style={{ padding: '12px', border: '1px solid var(--grid-line)', borderRadius: '6px', background: 'rgba(255,255,255,0.02)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '6px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '0.72rem', fontWeight: 'bold', color: 'var(--primary)', letterSpacing: '1px' }}>DEFAULT STRATEGY</span>
                            <button className="btn" onClick={goToTools} style={{ padding: '3px 8px', fontSize: '0.58rem', borderColor: '#0f0', color: '#0f0', whiteSpace: 'nowrap' }}>
                                + AUTO-REG (COURSEHUB)
                            </button>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '10px' }}>
                            <PillSelect
                                value={globalTrigger}
                                onChange={setGlobalTrigger}
                                options={[
                                    { value: 'crowd', label: 'CROWD TRIGGER' },
                                    { value: 'time', label: 'LAST MINUTE' }
                                ]}
                            />
                            <PillSelect
                                value={globalAuto}
                                onChange={setGlobalAuto}
                                options={[
                                    { value: 'onetime', label: 'ONE TIME' },
                                    { value: 'permanent', label: 'PERMANENT (EVERY SESSION)' }
                                ]}
                            />
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                            <button
                                className="btn"
                                disabled={actionLoadingGlobal || inactiveCourses.length === 0}
                                style={{ borderColor: '#0f0', color: '#0f0', padding: '7px 4px', fontSize: '0.62rem', fontWeight: 'bold', opacity: (actionLoadingGlobal || inactiveCourses.length === 0) ? 0.3 : 1 }}
                                onClick={activateGlobalCourses}
                            >
                                ARM ALL CLASSES ({inactiveCourses.length})
                            </button>
                            <button
                                className="btn"
                                disabled={actionLoadingGlobal || activeClassJobs.length === 0}
                                style={{ borderColor: '#f55', color: '#f55', padding: '7px 4px', fontSize: '0.62rem', fontWeight: 'bold', opacity: (actionLoadingGlobal || activeClassJobs.length === 0) ? 0.3 : 1 }}
                                onClick={deactivateGlobalCourses}
                            >
                                DISARM CLASSES ({activeClassJobs.length})
                            </button>
                            <button
                                className="btn"
                                disabled={actionLoadingGlobal || inactiveOrgs.length === 0}
                                style={{ borderColor: 'var(--accent)', color: 'var(--accent)', padding: '7px 4px', fontSize: '0.62rem', fontWeight: 'bold', opacity: (actionLoadingGlobal || inactiveOrgs.length === 0) ? 0.3 : 1 }}
                                onClick={activateGlobalActivities}
                            >
                                ARM ALL HOSTS ({inactiveOrgs.length})
                            </button>
                            <button
                                className="btn"
                                disabled={actionLoadingGlobal || activeOrgJobs.length === 0}
                                style={{ borderColor: '#f55', color: '#f55', padding: '7px 4px', fontSize: '0.62rem', fontWeight: 'bold', opacity: (actionLoadingGlobal || activeOrgJobs.length === 0) ? 0.3 : 1 }}
                                onClick={deactivateGlobalActivities}
                            >
                                DISARM HOSTS ({activeOrgJobs.length})
                            </button>
                        </div>
                    </div>

                    {/* Quick-Arm Inactive Classes */}
                    <div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--primary)', marginBottom: '6px', fontWeight: 'bold', letterSpacing: '0.8px' }}>
                            CLASSES READY TO ARM ({inactiveCourses.length})
                        </div>
                        {allCourses.length === 0 ? (
                            <div style={{ color: '#555', fontSize: '0.76rem', textAlign: 'center', padding: '14px', border: '1px dashed var(--grid-line)', borderRadius: '4px' }}>
                                No registered courses found.
                            </div>
                        ) : inactiveCourses.length === 0 ? (
                            <div style={{ color: '#0f0', fontSize: '0.72rem', textAlign: 'center', padding: '10px', border: '1px dashed rgba(0,255,0,0.2)', borderRadius: '4px' }}>
                                All registered courses are currently armed above.
                            </div>
                        ) : (
                            inactiveCourses.map(c => renderTargetRow(c, false))
                        )}
                    </div>

                    {/* Quick-Arm Inactive Followed Hosts */}
                    <div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--accent)', marginBottom: '6px', fontWeight: 'bold', letterSpacing: '0.8px' }}>
                            ACTIVITY HOSTS READY TO ARM ({inactiveOrgs.length})
                        </div>
                        {allOrgs.length === 0 ? (
                            <div style={{ color: '#555', fontSize: '0.76rem', textAlign: 'center', padding: '14px', border: '1px dashed var(--grid-line)', borderRadius: '4px' }}>
                                No followed activity hosts yet. Open the Activities tab to auto-detect hosts from your QR logs.
                            </div>
                        ) : inactiveOrgs.length === 0 ? (
                            <div style={{ color: 'var(--accent)', fontSize: '0.72rem', textAlign: 'center', padding: '10px', border: '1px dashed rgba(255,158,0,0.2)', borderRadius: '4px' }}>
                                All followed activity hosts are armed above.
                            </div>
                        ) : (
                            inactiveOrgs.map(o => renderTargetRow(o, true))
                        )}
                    </div>
                </div>
            )}

            {/* ===== NOTIFICATIONS (LOGS) TAB ===== */}
            {tab === 'history' && (
                <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', gap: '4px' }}>
                            {[
                                { id: 'all', label: `ALL (${notifications.length})` },
                                { id: 'success', label: 'SUCCESS' },
                                { id: 'fail', label: 'FAILED' }
                            ].map(f => (
                                <button
                                    key={f.id}
                                    className="btn"
                                    onClick={() => setNotifFilter(f.id)}
                                    style={{
                                        padding: '4px 8px',
                                        fontSize: '0.6rem',
                                        borderColor: notifFilter === f.id ? 'var(--primary)' : 'var(--grid-line)',
                                        color: notifFilter === f.id ? 'var(--primary)' : '#888'
                                    }}
                                >
                                    {f.label}
                                </button>
                            ))}
                        </div>
                        {notifications.length > 0 && (
                            <button className="btn" disabled={clearLoading} style={{ color: '#888', borderColor: 'var(--grid-line)', fontSize: '0.6rem', padding: '4px 8px' }} onClick={onClearAllNotifs}>
                                {clearLoading ? 'CLEARING...' : 'CLEAR ALL'}
                            </button>
                        )}
                    </div>

                    {notifications.length > 0 && (
                        <div style={{ fontSize: '0.6rem', color: '#666', marginBottom: '8px' }}>
                            Tap card to expand details • Swipe right to dismiss
                        </div>
                    )}

                    {filteredNotifs.length === 0 ? (
                        <div style={{ textAlign: 'center', color: '#555', fontSize: '0.8rem', padding: '24px', border: '1px dashed var(--grid-line)', borderRadius: '4px' }}>
                            NO LOGS MATCHING FILTER
                        </div>
                    ) : (
                        filteredNotifs.map(n => (
                            <SwipeableNotification
                                key={n.id}
                                n={n}
                                formatMode={formatMode}
                                fmtDate={fmtDate}
                                onDismiss={onDismissNotif}
                            />
                        ))
                    )}
                </div>
            )}

            {/* ===== SETTINGS (ALERTS) TAB ===== */}
            {tab === 'settings' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {settingsLoading && !vapidKey ? (
                        <div style={{ color: '#888', fontSize: '0.8rem', padding: '16px', textAlign: 'center' }}>Loading alert preferences...</div>
                    ) : (
                        <>
                            <div style={{ padding: '14px', border: '1px solid var(--grid-line)', borderRadius: '6px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                                <div style={{ fontSize: '0.72rem', fontWeight: 'bold', color: 'var(--primary)', letterSpacing: '1px' }}>MASTER CHANNELS</div>

                                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: '#ddd', fontSize: '0.82rem' }}>
                                    <div>
                                        <div>Enable Notifications Globally</div>
                                        <div style={{ fontSize: '0.64rem', color: '#666' }}>Master toggle for logs and push alerts</div>
                                    </div>
                                    <label className="switch">
                                        <input type="checkbox" checked={userSettings.notif_enabled} onChange={e => handleSettingChange('notif_enabled', e.target.checked)} />
                                        <span className="slider"></span>
                                    </label>
                                </label>

                                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: userSettings.notif_enabled ? '#ddd' : '#555', fontSize: '0.82rem' }}>
                                    <div>
                                        <div>Browser Push Notifications</div>
                                        <div style={{ fontSize: '0.64rem', color: '#666' }}>Deliver alerts directly to this device</div>
                                    </div>
                                    <label className="switch">
                                        <input type="checkbox" disabled={!userSettings.notif_enabled} checked={userSettings.notif_push_enabled} onChange={e => handleSettingChange('notif_push_enabled', e.target.checked)} />
                                        <span className="slider"></span>
                                    </label>
                                </label>
                            </div>

                            <div style={{ padding: '14px', border: '1px solid var(--grid-line)', borderRadius: '6px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                                <div style={{ fontSize: '0.72rem', fontWeight: 'bold', color: 'var(--primary)', letterSpacing: '1px' }}>AUTOMATION &amp; REMINDERS</div>

                                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: userSettings.notif_enabled ? '#ddd' : '#555', fontSize: '0.82rem' }}>
                                    <span>Autojob Scan Results</span>
                                    <label className="switch">
                                        <input type="checkbox" disabled={!userSettings.notif_enabled} checked={userSettings.notif_autojobs} onChange={e => handleSettingChange('notif_autojobs', e.target.checked)} />
                                        <span className="slider"></span>
                                    </label>
                                </label>

                                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: userSettings.notif_enabled ? '#ddd' : '#555', fontSize: '0.82rem' }}>
                                    <span>Daily Schedule Digest</span>
                                    <label className="switch">
                                        <input type="checkbox" disabled={!userSettings.notif_enabled} checked={userSettings.notif_daily} onChange={e => handleSettingChange('notif_daily', e.target.checked)} />
                                        <span className="slider"></span>
                                    </label>
                                </label>

                                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: userSettings.notif_enabled ? '#ddd' : '#555', fontSize: '0.82rem' }}>
                                    <span>Pre-Class Awareness Reminder</span>
                                    <label className="switch">
                                        <input type="checkbox" disabled={!userSettings.notif_enabled} checked={userSettings.notif_class_awareness} onChange={e => handleSettingChange('notif_class_awareness', e.target.checked)} />
                                        <span className="slider"></span>
                                    </label>
                                </label>

                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: (!userSettings.notif_enabled || !userSettings.notif_class_awareness) ? 0.45 : 1 }}>
                                    <span style={{ color: '#ccc', fontSize: '0.8rem' }}>Lead Time Before Class</span>
                                    <div style={{ display: 'flex', gap: '4px' }}>
                                        {[15, 30, 60, 120].map(m => {
                                            const active = Number(userSettings.notif_awareness_time) === m;
                                            return (
                                                <button
                                                    key={m}
                                                    className="btn"
                                                    disabled={!userSettings.notif_enabled || !userSettings.notif_class_awareness}
                                                    onClick={() => handleSettingChange('notif_awareness_time', m)}
                                                    style={{
                                                        padding: '4px 8px',
                                                        fontSize: '0.62rem',
                                                        borderColor: active ? 'var(--primary)' : 'var(--grid-line)',
                                                        color: active ? 'var(--primary)' : '#888',
                                                        background: active ? 'rgba(0,243,255,0.1)' : 'transparent'
                                                    }}
                                                >
                                                    {m}m
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
