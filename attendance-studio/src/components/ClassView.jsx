import React from 'react';
import { ExpandedProgress, getStats } from './DashboardViews';

export default function ClassView({ course, timetableEntry, sessions, onClose, onAction, onExempt, onAutoscan, onCancelAutoscan, isLoading, actionLoading, liveStats, onRefreshLive, onOpenStaff }) {
    if (!course) return null;
    const livePct = liveStats?.total > 0 ? Math.min(100, Math.round((liveStats.present / liveStats.total) * 100)) : 0;
    const lecturers = course.lecturers || [];
    return (
        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', flex: '1 0 auto' }}>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '20px', paddingTop: '15px' }}>
                <button 
                    className="btn" 
                    style={{ borderColor: 'var(--accent)', color: 'var(--accent)', padding: '8px 25px', fontWeight: 'bold' }} 
                    onClick={onClose}
                >
                    {'◄ GO BACK'}
                </button>
            </div>
            
            {/* Body */}
            <div style={{ flex: '1 0 auto', display: 'flex', flexDirection: 'column', padding: '0 15px 15px 15px' }}>
                <div style={{ textAlign: 'center', fontWeight: 'bold', fontSize: 'clamp(0.85rem, 2vh, 1.1rem)', color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: '4px' }}>
                    {course.code}
                </div>
                <div style={{ fontSize: 'clamp(0.7rem, 1.5vh, 0.9rem)', color: 'var(--text-dim)', textAlign: 'center', marginBottom: '6px' }}>
                    {course.name}
                </div>
                {timetableEntry && (
                    <div style={{ fontSize: 'clamp(0.6rem, 1.2vh, 0.75rem)', color: '#888', textAlign: 'center', textTransform: 'uppercase', marginBottom: lecturers.length ? '6px' : '12px', letterSpacing: '1px' }}>
                        <span style={{ color: 'var(--accent)' }}>{timetableEntry.group}</span> • {timetableEntry.loc}
                    </div>
                )}
                {lecturers.length > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
                        {lecturers.map(l => (
                            <button
                                key={l.staff_no || l.name}
                                className="btn"
                                onClick={() => onOpenStaff && l.staff_no && onOpenStaff(l.staff_no, l.name)}
                                style={{
                                    padding: '2px 8px',
                                    fontSize: '0.64rem',
                                    borderColor: 'rgba(0, 243, 255, 0.3)',
                                    color: 'var(--primary)',
                                    background: 'rgba(0, 243, 255, 0.05)'
                                }}
                            >
                                👤 {l.name}
                            </button>
                        ))}
                    </div>
                )}

                {liveStats && (
                    <div style={{
                        marginBottom: '12px',
                        padding: '10px 12px',
                        borderRadius: '4px',
                        border: `1px solid ${liveStats.qr_active ? 'rgba(0, 255, 0, 0.35)' : 'rgba(0, 243, 255, 0.25)'}`,
                        background: liveStats.qr_active ? 'rgba(0, 255, 0, 0.05)' : 'rgba(0, 243, 255, 0.04)'
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.72rem', fontWeight: 'bold' }}>
                                <span style={{ color: liveStats.qr_active ? '#0f0' : 'var(--primary)' }}>
                                    ● LIVE IN CLASS: {liveStats.present}/{liveStats.total}
                                </span>
                                <span style={{
                                    fontSize: '0.58rem',
                                    padding: '1px 6px',
                                    borderRadius: '3px',
                                    border: `1px solid ${liveStats.qr_active ? '#0f0' : '#666'}`,
                                    color: liveStats.qr_active ? '#0f0' : '#888'
                                }}>
                                    {liveStats.qr_active ? 'QR ACTIVE' : liveStats.has_session ? 'QR CLOSED' : 'NO SESSION TODAY'}
                                </span>
                            </div>
                            {onRefreshLive && (
                                <button
                                    className="btn"
                                    onClick={onRefreshLive}
                                    style={{ padding: '2px 8px', fontSize: '0.58rem', borderColor: 'rgba(0,243,255,0.35)', color: 'var(--primary)' }}
                                >
                                    ↻
                                </button>
                            )}
                        </div>
                        <div style={{ height: '4px', width: '100%', background: 'rgba(255,255,255,0.06)', borderRadius: '2px', overflow: 'hidden' }}>
                            <div style={{ height: '100%', width: `${livePct}%`, background: liveStats.qr_active ? '#0f0' : 'var(--primary)', transition: 'width 0.5s ease' }} />
                        </div>
                    </div>
                )}
                
                <ExpandedProgress 
                    stat={getStats(sessions)} 
                    isFirstExpand={true} 
                    statContent={getStats(sessions).text} 
                    c={course} 
                    actionLoading={actionLoading} 
                    onCancelAutoscan={onCancelAutoscan} 
                    onAutoscan={onAutoscan} 
                    isLoadingSessions={isLoading} 
                    sessionsForExpanded={sessions} 
                    onAction={onAction} 
                    onExempt={onExempt} 
                />
            </div>
        </div>
    );
}
