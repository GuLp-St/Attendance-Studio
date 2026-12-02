import React, { useState } from 'react';
import Skeleton from './Skeleton';

export default function TodaysEvents({
    eventsData,
    loading,
    onRefresh,
    onAction,
    onOpenHost,
    actionBusy
}) {
    const [showUpcoming, setShowUpcoming] = useState(false);

    const todayEvents = eventsData?.today || [];
    const upcomingEvents = eventsData?.upcoming || [];

    const renderStatusStyle = (status) => {
        if (status?.includes('Present') || status?.includes('Completed')) {
            return { color: '#0f0', borderColor: '#0f0' };
        }
        if (status?.includes('Checked')) {
            return { color: 'var(--accent)', borderColor: 'var(--accent)' };
        }
        return { color: '#f55', borderColor: 'rgba(255, 85, 85, 0.5)' };
    };

    return (
        <div style={{ padding: '0 10px', marginBottom: '18px' }}>
            {/* Section Header */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingBottom: '6px',
                marginBottom: '10px',
                borderBottom: '1px solid rgba(255, 158, 0, 0.25)'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        background: todayEvents.length > 0 ? 'var(--accent)' : '#555',
                        boxShadow: todayEvents.length > 0 ? '0 0 8px var(--accent)' : 'none',
                        display: 'inline-block'
                    }} />
                    <span style={{
                        fontSize: '0.78rem',
                        fontWeight: 'bold',
                        letterSpacing: '1.5px',
                        color: 'var(--accent)'
                    }}>
                        TODAY&apos;S EVENTS
                    </span>
                    {!loading && (
                        <span style={{
                            fontSize: '0.65rem',
                            color: '#000',
                            background: todayEvents.length > 0 ? 'var(--accent)' : '#555',
                            padding: '1px 6px',
                            borderRadius: '10px',
                            fontWeight: 'bold'
                        }}>
                            {todayEvents.length}
                        </span>
                    )}
                </div>
                <button
                    className="btn"
                    onClick={onRefresh}
                    disabled={loading}
                    style={{
                        padding: '3px 10px',
                        fontSize: '0.62rem',
                        borderColor: 'rgba(255, 158, 0, 0.4)',
                        color: 'var(--accent)',
                        opacity: loading ? 0.5 : 1
                    }}
                >
                    {loading ? 'SYNCING...' : 'REFRESH'}
                </button>
            </div>

            {/* Body */}
            {loading && !eventsData ? (
                <>
                    <Skeleton type="session-row" />
                    <Skeleton type="session-row" />
                </>
            ) : todayEvents.length === 0 ? (
                <div style={{
                    padding: '16px',
                    textAlign: 'center',
                    border: '1px dashed rgba(255, 158, 0, 0.2)',
                    borderRadius: '4px',
                    background: 'rgba(255, 158, 0, 0.02)',
                    color: '#777',
                    fontSize: '0.75rem',
                    letterSpacing: '1px'
                }}>
                    NO CAMPUS EVENTS SCHEDULED TODAY
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {todayEvents.map(evt => {
                        const stStyle = renderStatusStyle(evt.status);
                        const timeStr = evt.end ? `${evt.start} - ${evt.end}` : evt.start;
                        return (
                            <div
                                key={evt.id}
                                style={{
                                    padding: '12px',
                                    border: '1px solid var(--grid-line)',
                                    borderLeft: '3px solid var(--accent)',
                                    borderRadius: '4px',
                                    background: 'rgba(255, 158, 0, 0.04)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '8px'
                                }}
                            >
                                {/* Top Row: Title & Status */}
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{
                                            fontSize: '0.9rem',
                                            fontWeight: 'bold',
                                            color: '#fff',
                                            lineHeight: 1.25,
                                            wordBreak: 'break-word'
                                        }}>
                                            {evt.name}
                                        </div>
                                        <div style={{
                                            display: 'flex',
                                            flexWrap: 'wrap',
                                            alignItems: 'center',
                                            gap: '6px',
                                            marginTop: '4px',
                                            fontSize: '0.68rem'
                                        }}>
                                            <span
                                                onClick={() => onOpenHost(evt.org_id, evt.org_name)}
                                                style={{
                                                    color: 'var(--primary)',
                                                    cursor: 'pointer',
                                                    textDecoration: 'underline',
                                                    textUnderlineOffset: '2px'
                                                }}
                                            >
                                                {evt.org_name}
                                            </span>
                                            {evt.is_followed && (
                                                <span style={{
                                                    fontSize: '0.55rem',
                                                    color: '#0f0',
                                                    border: '1px solid rgba(0,255,0,0.4)',
                                                    padding: '0 4px',
                                                    borderRadius: '3px'
                                                }}>
                                                    FOLLOWING
                                                </span>
                                            )}
                                            {evt.require_checkout && (
                                                <span style={{
                                                    fontSize: '0.55rem',
                                                    color: 'var(--accent)',
                                                    border: '1px solid rgba(255,158,0,0.4)',
                                                    padding: '0 4px',
                                                    borderRadius: '3px'
                                                }}>
                                                    CHECK-OUT REQ
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    <div style={{
                                        fontSize: '0.65rem',
                                        fontWeight: 'bold',
                                        padding: '3px 7px',
                                        borderRadius: '3px',
                                        border: '1px solid',
                                        flexShrink: 0,
                                        ...stStyle
                                    }}>
                                        {evt.status || 'Absent'}
                                    </div>
                                </div>

                                {/* Meta & Live Headcount */}
                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    flexWrap: 'wrap',
                                    gap: '6px',
                                    fontSize: '0.68rem',
                                    color: '#aaa'
                                }}>
                                    <span>
                                        {evt.location} {timeStr ? `• ${timeStr}` : ''}
                                    </span>
                                    <span style={{
                                        color: 'var(--primary)',
                                        fontWeight: 'bold',
                                        background: 'rgba(0, 243, 255, 0.08)',
                                        border: '1px solid rgba(0, 243, 255, 0.25)',
                                        padding: '2px 7px',
                                        borderRadius: '10px',
                                        fontSize: '0.64rem'
                                    }}>
                                        ● {evt.checkin_count ?? 0} IN
                                        {evt.require_checkout ? ` • ${evt.checkout_count ?? 0} OUT` : ''}
                                    </span>
                                </div>

                                {/* Quick Actions */}
                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                    {evt.log_id ? (
                                        <>
                                            {evt.can_checkout && (
                                                <>
                                                    <button
                                                        className="btn btn-scan"
                                                        disabled={actionBusy}
                                                        onClick={() => onAction('act_scan_out', evt.id, evt.org_id, true)}
                                                        style={{ padding: '4px 10px', fontSize: '0.65rem' }}
                                                    >
                                                        SCAN OUT
                                                    </button>
                                                    <button
                                                        className="btn"
                                                        disabled={actionBusy}
                                                        onClick={() => onAction('act_manual_out', evt.id, evt.org_id, true)}
                                                        style={{ padding: '4px 10px', fontSize: '0.65rem' }}
                                                    >
                                                        MAN OUT
                                                    </button>
                                                </>
                                            )}
                                            <button
                                                className="btn btn-del"
                                                disabled={actionBusy}
                                                onClick={() => onAction('act_delete', evt.log_id, evt.org_id, true)}
                                                style={{ padding: '4px 10px', fontSize: '0.65rem' }}
                                            >
                                                DELETE
                                            </button>
                                        </>
                                    ) : (
                                        <>
                                            <button
                                                className="btn btn-scan"
                                                disabled={actionBusy}
                                                onClick={() => onAction('act_scan_in', evt.id, evt.org_id, true)}
                                                style={{ padding: '4px 10px', fontSize: '0.65rem' }}
                                            >
                                                SCAN IN
                                            </button>
                                            <button
                                                className="btn"
                                                disabled={actionBusy}
                                                onClick={() => onAction('act_manual_in', evt.id, evt.org_id, true)}
                                                style={{ padding: '4px 10px', fontSize: '0.65rem' }}
                                            >
                                                MANUAL IN
                                            </button>
                                        </>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Optional Upcoming Week Peek */}
            {upcomingEvents.length > 0 && (
                <div style={{ marginTop: '10px' }}>
                    <button
                        className="btn"
                        onClick={() => setShowUpcoming(v => !v)}
                        style={{
                            width: '100%',
                            padding: '5px 10px',
                            fontSize: '0.64rem',
                            color: '#888',
                            borderColor: 'var(--grid-line)',
                            background: 'rgba(255,255,255,0.02)'
                        }}
                    >
                        {showUpcoming ? `▲ HIDE UPCOMING (${upcomingEvents.length})` : `▼ UPCOMING THIS WEEK (${upcomingEvents.length})`}
                    </button>
                    {showUpcoming && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' }}>
                            {upcomingEvents.map(evt => (
                                <div
                                    key={evt.id}
                                    onClick={() => onOpenHost(evt.org_id, evt.org_name)}
                                    style={{
                                        padding: '8px 10px',
                                        border: '1px solid var(--grid-line)',
                                        borderRadius: '4px',
                                        background: 'rgba(255,255,255,0.02)',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        gap: '10px',
                                        cursor: 'pointer'
                                    }}
                                >
                                    <div style={{ minWidth: 0, flex: 1 }}>
                                        <div style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#ddd', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {evt.name}
                                        </div>
                                        <div style={{ fontSize: '0.64rem', color: '#888', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {evt.org_name} • {evt.location}
                                        </div>
                                    </div>
                                    <div style={{ textAlign: 'right', flexShrink: 0, fontSize: '0.65rem', color: 'var(--accent)' }}>
                                        <div>{evt.date}</div>
                                        <div style={{ color: '#777' }}>{evt.start}</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
