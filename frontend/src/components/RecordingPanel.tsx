import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useEEGStore } from '../store/eeg';
import { Recording, RecordingFrame } from '../types';

const CHANNEL_NAMES: Record<string, string> = {
  Fp1: '左前额', Fp2: '右前额', F3: '左额', F4: '右额',
  C3: '左中央', C4: '右中央', P3: '左顶', P4: '右顶',
  O1: '左枕', O2: '右枕'
};

const formatDuration = (seconds: number): string => {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const formatTime = (ms: number): string => {
  return new Date(ms).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

interface StateSegment {
  status: 'focused' | 'relaxed' | 'fatigued' | 'neutral';
  statusLabel: string;
  statusColor: string;
  startTime: number;
  endTime: number;
  duration: number;
  frames: RecordingFrame[];
  avgFocus: number;
  avgRelaxation: number;
  avgFatigue: number;
  isAbnormal: boolean;
}

const STATUS_ICONS: Record<string, string> = {
  focused: '🎯',
  relaxed: '🍃',
  fatigued: '😴',
  neutral: '🧘',
};

const aggregateStateSegments = (frames: RecordingFrame[]): StateSegment[] => {
  if (frames.length === 0) return [];
  const segments: StateSegment[] = [];
  let currentStatus = frames[0].brainState.status;
  let segmentFrames: RecordingFrame[] = [frames[0]];
  let segmentStart = frames[0].relativeTime;

  const flushSegment = () => {
    const focusSum = segmentFrames.reduce((s, f) => s + f.brainState.focus, 0);
    const relaxSum = segmentFrames.reduce((s, f) => s + f.brainState.relaxation, 0);
    const fatigueSum = segmentFrames.reduce((s, f) => s + f.brainState.fatigue, 0);
    const n = segmentFrames.length;
    const lastFrame = segmentFrames[n - 1];
    const isAbnormal = currentStatus === 'fatigued';
    segments.push({
      status: currentStatus,
      statusLabel: lastFrame.brainState.statusLabel,
      statusColor: lastFrame.brainState.statusColor,
      startTime: segmentStart,
      endTime: lastFrame.relativeTime + (lastFrame.eeg?.duration || 3),
      duration: (lastFrame.relativeTime + (lastFrame.eeg?.duration || 3)) - segmentStart,
      frames: [...segmentFrames],
      avgFocus: focusSum / n,
      avgRelaxation: relaxSum / n,
      avgFatigue: fatigueSum / n,
      isAbnormal,
    });
  };

  for (let i = 1; i < frames.length; i++) {
    const frame = frames[i];
    if (frame.brainState.status !== currentStatus) {
      flushSegment();
      currentStatus = frame.brainState.status;
      segmentFrames = [frame];
      segmentStart = frame.relativeTime;
    } else {
      segmentFrames.push(frame);
    }
  }
  flushSegment();
  return segments;
};

export const RecordingPanel: React.FC = () => {
  const {
    isRecording,
    currentRecordingFrames,
    recordings,
    playbackMode,
    activeRecording,
    playbackState,
    startRecording,
    stopRecording,
    deleteRecording,
    enterPlaybackMode,
    exitPlaybackMode,
    setPlaybackTime,
    togglePlayback,
    setPlaybackPlaying,
    selectedChannel,
  } = useEEGStore();

  const [recordingName, setRecordingName] = useState('');
  const [showNameDialog, setShowNameDialog] = useState(false);
  const [elapsedTime, setElapsedTime] = useState(0);
  const timerRef = useRef<number | null>(null);
  const playbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isRecording) {
      timerRef.current = window.setInterval(() => {
        setElapsedTime(currentRecordingFrames.length * 3);
      }, 1000);
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setElapsedTime(0);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isRecording, currentRecordingFrames.length]);

  useEffect(() => {
    if (playbackState.isPlaying && activeRecording) {
      playbackTimerRef.current = window.setInterval(() => {
        const { playbackState, activeRecording, setPlaybackTime, setPlaybackPlaying } = useEEGStore.getState();
        if (!activeRecording) return;
        const newTime = playbackState.currentTime + 0.1;
        if (newTime >= activeRecording.duration) {
          setPlaybackTime(activeRecording.duration);
          setPlaybackPlaying(false);
        } else {
          setPlaybackTime(newTime);
        }
      }, 100);
    } else {
      if (playbackTimerRef.current) {
        clearInterval(playbackTimerRef.current);
        playbackTimerRef.current = null;
      }
    }
    return () => {
      if (playbackTimerRef.current) clearInterval(playbackTimerRef.current);
    };
  }, [playbackState.isPlaying, activeRecording]);

  const stateSegments = useMemo(() => {
    if (!activeRecording) return [];
    return aggregateStateSegments(activeRecording.frames);
  }, [activeRecording]);

  const abnormalSegments = useMemo(() => {
    return stateSegments.filter(s => s.isAbnormal || s.status !== 'neutral');
  }, [stateSegments]);

  const handleJumpToSegment = (segment: StateSegment) => {
    if (!activeRecording) return;
    setPlaybackTime(Math.min(segment.startTime, activeRecording.duration));
    if (!playbackState.isPlaying) {
      setPlaybackPlaying(true);
    }
  };

  const isCurrentTimeInSegment = (segment: StateSegment): boolean => {
    return playbackState.currentTime >= segment.startTime && playbackState.currentTime < segment.endTime;
  };

  const handleStartRecording = () => {
    startRecording();
  };

  const handleStopRecording = () => {
    setShowNameDialog(true);
  };

  const handleConfirmSave = () => {
    stopRecording(recordingName.trim());
    setRecordingName('');
    setShowNameDialog(false);
  };

  const handleCancelSave = () => {
    useEEGStore.setState({
      isRecording: false,
      recordingStartTime: 0,
      currentRecordingFrames: [],
    });
    setShowNameDialog(false);
    setRecordingName('');
  };

  const handlePlayRecording = (recording: Recording) => {
    enterPlaybackMode(recording);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    setPlaybackTime(time);
  };

  const handleProgressClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!activeRecording) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const percentage = Math.max(0, Math.min(1, x / rect.width));
    const time = percentage * activeRecording.duration;
    setPlaybackTime(time);
  };

  return (
    <div style={{ padding: '16px', background: '#fff', borderRadius: '12px', margin: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
      <h3 style={{ margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span style={{ fontSize: '20px' }}>⏺</span>
        录制与回放
      </h3>

      {!playbackMode && (
        <div style={{ marginBottom: '16px' }}>
          {!isRecording ? (
            <button
              onClick={handleStartRecording}
              style={{
                width: '100%',
                padding: '12px',
                background: 'linear-gradient(135deg, #d32f2f, #b71c1c)',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                fontSize: '14px',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                transition: 'transform 0.2s',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.transform = 'scale(1.02)')}
              onMouseLeave={(e) => (e.currentTarget.style.transform = 'scale(1)')}
            >
              <span style={{ fontSize: '16px' }}>⏺</span>
              开始录制 ({CHANNEL_NAMES[selectedChannel] || selectedChannel})
            </button>
          ) : (
            <div>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px',
                background: '#ffebee',
                borderRadius: '8px',
                marginBottom: '12px',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{
                    width: '10px',
                    height: '10px',
                    borderRadius: '50%',
                    background: '#d32f2f',
                    animation: 'pulse 1s infinite',
                  }} />
                  <span style={{ fontSize: '13px', fontWeight: 500, color: '#d32f2f' }}>录制中</span>
                </div>
                <span style={{ fontSize: '14px', fontWeight: 600, color: '#333' }}>
                  {formatDuration(elapsedTime)} · {currentRecordingFrames.length} 帧
                </span>
              </div>
              <button
                onClick={handleStopRecording}
                style={{
                  width: '100%',
                  padding: '10px',
                  background: '#757575',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                ⏹ 停止录制
              </button>
            </div>
          )}
        </div>
      )}

      {playbackMode && activeRecording && (
        <div style={{
          marginBottom: '16px',
          padding: '14px',
          background: 'linear-gradient(135deg, #e3f2fd, #bbdefb)',
          borderRadius: '10px',
          border: '1px solid #90caf9',
        }}>
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '12px',
          }}>
            <div>
              <div style={{ fontSize: '13px', fontWeight: 600, color: '#1565c0' }}>
                {activeRecording.name}
              </div>
              <div style={{ fontSize: '11px', color: '#666', marginTop: '2px' }}>
                {CHANNEL_NAMES[activeRecording.channel] || activeRecording.channel} · {formatDuration(activeRecording.duration)}
              </div>
            </div>
            <button
              onClick={exitPlaybackMode}
              style={{
                padding: '6px 12px',
                background: '#fff',
                color: '#1565c0',
                border: '1px solid #90caf9',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              退出回放
            </button>
          </div>

          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            marginBottom: '10px',
          }}>
            <button
              onClick={togglePlayback}
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '50%',
                background: '#1565c0',
                color: '#fff',
                border: 'none',
                fontSize: '18px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {playbackState.isPlaying ? '⏸' : '▶'}
            </button>

            <div style={{ flex: 1 }}>
              <div
                onClick={handleProgressClick}
                style={{
                  height: '12px',
                  background: '#e3f2fd',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  position: 'relative',
                  overflow: 'hidden',
                  display: 'flex',
                }}
              >
                {stateSegments.map((seg, idx) => {
                  const startPct = (seg.startTime / activeRecording.duration) * 100;
                  const widthPct = ((seg.endTime - seg.startTime) / activeRecording.duration) * 100;
                  return (
                    <div
                      key={idx}
                      title={`${seg.statusLabel} ${formatDuration(seg.startTime)} - ${formatDuration(seg.endTime)}`}
                      style={{
                        height: '100%',
                        width: `${widthPct}%`,
                        background: seg.statusColor,
                        opacity: seg.isAbnormal ? 0.85 : 0.55,
                        borderLeft: idx > 0 ? '1px solid rgba(255,255,255,0.6)' : 'none',
                        transition: 'opacity 0.2s',
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
                      onMouseLeave={(e) => (e.currentTarget.style.opacity = seg.isAbnormal ? '0.85' : '0.55')}
                    />
                  );
                })}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    height: '100%',
                    background: 'rgba(0,0,0,0.25)',
                    width: `${(playbackState.currentTime / activeRecording.duration) * 100}%`,
                    borderRadius: '6px',
                    transition: 'width 0.1s linear',
                    pointerEvents: 'none',
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    left: `${(playbackState.currentTime / activeRecording.duration) * 100}%`,
                    top: '-2px',
                    width: '3px',
                    height: '16px',
                    background: '#0d47a1',
                    borderRadius: '2px',
                    transform: 'translateX(-50%)',
                    boxShadow: '0 0 4px rgba(13,71,161,0.6)',
                    pointerEvents: 'none',
                  }}
                />
              </div>
              <input
                type="range"
                min="0"
                max={activeRecording.duration}
                step="0.1"
                value={playbackState.currentTime}
                onChange={handleSeek}
                style={{
                  width: '100%',
                  marginTop: '4px',
                  opacity: 0,
                  position: 'absolute',
                  pointerEvents: 'none',
                }}
              />
            </div>

            <span style={{ fontSize: '12px', color: '#666', minWidth: '70px', textAlign: 'right' }}>
              {formatDuration(playbackState.currentTime)} / {formatDuration(activeRecording.duration)}
            </span>
          </div>

          {playbackState.currentFrame && (
            <div style={{
              display: 'flex',
              gap: '8px',
              flexWrap: 'wrap',
              padding: '8px',
              background: 'rgba(255,255,255,0.5)',
              borderRadius: '6px',
              marginBottom: '12px',
            }}>
              <span style={{ fontSize: '11px', color: '#1976d2' }}>专注: {playbackState.currentFrame.brainState.focus.toFixed(0)}</span>
              <span style={{ fontSize: '11px', color: '#388e3c' }}>放松: {playbackState.currentFrame.brainState.relaxation.toFixed(0)}</span>
              <span style={{ fontSize: '11px', color: '#d32f2f' }}>疲劳: {playbackState.currentFrame.brainState.fatigue.toFixed(0)}</span>
              <span style={{ fontSize: '11px', color: '#666' }}>|</span>
              <span style={{ fontSize: '11px', color: '#1565c0' }}>α: {playbackState.currentFrame.bands.alpha.toFixed(2)}</span>
              <span style={{ fontSize: '11px', color: '#e53935' }}>β: {playbackState.currentFrame.bands.beta.toFixed(2)}</span>
              <span style={{ fontSize: '11px', color: '#2e7d32' }}>θ: {playbackState.currentFrame.bands.theta.toFixed(2)}</span>
            </div>
          )}

          {stateSegments.length > 0 && (
            <div style={{
              padding: '10px',
              background: 'rgba(255,255,255,0.6)',
              borderRadius: '8px',
              border: '1px solid rgba(144, 202, 249, 0.5)',
            }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '8px',
              }}>
                <div style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#0d47a1',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}>
                  <span>📍</span>
                  状态片段定位
                  <span style={{
                    fontSize: '10px',
                    padding: '2px 6px',
                    background: '#fff',
                    borderRadius: '10px',
                    color: '#666',
                    fontWeight: 400,
                  }}>
                    共 {stateSegments.length} 段
                  </span>
                </div>
                {abnormalSegments.length > 0 && (
                  <span style={{
                    fontSize: '10px',
                    padding: '2px 8px',
                    background: '#ffebee',
                    color: '#d32f2f',
                    borderRadius: '10px',
                    fontWeight: 500,
                  }}>
                    ⚠ 异常 {abnormalSegments.filter(s => s.isAbnormal).length} 段
                  </span>
                )}
              </div>

              <div style={{
                maxHeight: '180px',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}>
                {stateSegments.map((seg, idx) => {
                  const isActive = isCurrentTimeInSegment(seg);
                  return (
                    <div
                      key={idx}
                      onClick={() => handleJumpToSegment(seg)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '8px 10px',
                        borderRadius: '6px',
                        cursor: 'pointer',
                        background: isActive
                          ? `${seg.statusColor}20`
                          : seg.isAbnormal
                          ? '#fff5f5'
                          : '#fff',
                        border: isActive
                          ? `2px solid ${seg.statusColor}`
                          : `1px solid ${seg.isAbnormal ? '#ffcdd2' : '#e0e0e0'}`,
                        transition: 'all 0.2s ease',
                        position: 'relative',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.transform = 'translateX(2px)';
                        e.currentTarget.style.boxShadow = '0 2px 6px rgba(0,0,0,0.08)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.transform = 'translateX(0)';
                        e.currentTarget.style.boxShadow = 'none';
                      }}
                    >
                      <div style={{
                        width: '32px',
                        height: '32px',
                        borderRadius: '8px',
                        background: `${seg.statusColor}15`,
                        border: `1.5px solid ${seg.statusColor}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '16px',
                        flexShrink: 0,
                      }}>
                        {STATUS_ICONS[seg.status] || '🧘'}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          marginBottom: '2px',
                        }}>
                          <span style={{
                            fontSize: '12px',
                            fontWeight: 600,
                            color: seg.statusColor,
                          }}>
                            {seg.statusLabel}
                          </span>
                          {seg.isAbnormal && (
                            <span style={{
                              fontSize: '9px',
                              padding: '1px 5px',
                              background: '#d32f2f',
                              color: '#fff',
                              borderRadius: '8px',
                              fontWeight: 500,
                            }}>
                              异常
                            </span>
                          )}
                          {isActive && (
                            <span style={{
                              fontSize: '9px',
                              padding: '1px 5px',
                              background: '#1565c0',
                              color: '#fff',
                              borderRadius: '8px',
                              fontWeight: 500,
                            }}>
                              当前
                            </span>
                          )}
                        </div>
                        <div style={{
                          fontSize: '10px',
                          color: '#888',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                        }}>
                          <span>⏱ {formatDuration(seg.startTime)} - {formatDuration(seg.endTime)}</span>
                          <span style={{ color: '#bbb' }}>·</span>
                          <span>{seg.duration.toFixed(1)}s</span>
                        </div>
                        <div style={{
                          display: 'flex',
                          gap: '10px',
                          marginTop: '3px',
                          fontSize: '10px',
                          color: '#666',
                        }}>
                          <span style={{ color: '#1976d2' }}>🎯{seg.avgFocus.toFixed(0)}</span>
                          <span style={{ color: '#388e3c' }}>🍃{seg.avgRelaxation.toFixed(0)}</span>
                          <span style={{ color: '#d32f2f' }}>😴{seg.avgFatigue.toFixed(0)}</span>
                        </div>
                      </div>

                      <div style={{
                        fontSize: '16px',
                        color: isActive ? seg.statusColor : '#bbb',
                        flexShrink: 0,
                      }}>
                        {isActive ? '●' : '▶'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      <div>
        <div style={{
          fontSize: '12px',
          color: '#666',
          marginBottom: '8px',
          fontWeight: 500,
        }}>
          历史录制 ({recordings.length})
        </div>
        {recordings.length === 0 ? (
          <div style={{
            padding: '24px',
            textAlign: 'center',
            color: '#999',
            fontSize: '13px',
            border: '1px dashed #e0e0e0',
            borderRadius: '8px',
          }}>
            暂无录制记录
          </div>
        ) : (
          <div style={{ maxHeight: '280px', overflow: 'auto' }}>
            {[...recordings].reverse().map((recording) => (
              <div
                key={recording.id}
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  border: activeRecording?.id === recording.id
                    ? '2px solid #1565c0'
                    : '1px solid #e0e0e0',
                  marginBottom: '8px',
                  background: activeRecording?.id === recording.id ? '#e3f2fd' : '#fff',
                }}
              >
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  marginBottom: '6px',
                }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{
                      fontSize: '13px',
                      fontWeight: 600,
                      color: '#333',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}>
                      {recording.name}
                    </div>
                    <div style={{ fontSize: '11px', color: '#999', marginTop: '2px' }}>
                      {formatTime(recording.startTime)} · {CHANNEL_NAMES[recording.channel] || recording.channel}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                    <button
                      onClick={() => handlePlayRecording(recording)}
                      style={{
                        padding: '4px 10px',
                        background: activeRecording?.id === recording.id ? '#1565c0' : '#f5f5f5',
                        color: activeRecording?.id === recording.id ? '#fff' : '#1565c0',
                        border: 'none',
                        borderRadius: '4px',
                        fontSize: '11px',
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      {activeRecording?.id === recording.id ? '回放中' : '▶ 回放'}
                    </button>
                    <button
                      onClick={() => deleteRecording(recording.id)}
                      style={{
                        padding: '4px 8px',
                        background: '#ffebee',
                        color: '#d32f2f',
                        border: 'none',
                        borderRadius: '4px',
                        fontSize: '11px',
                        cursor: 'pointer',
                      }}
                    >
                      🗑
                    </button>
                  </div>
                </div>
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}>
                  <span style={{ fontSize: '11px', color: '#666' }}>
                    时长: {formatDuration(recording.duration)} · {recording.frames.length} 帧
                  </span>
                  <span style={{ fontSize: '11px', color: '#999' }}>
                    {recording.channel}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showNameDialog && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
        }}>
          <div style={{
            background: '#fff',
            padding: '24px',
            borderRadius: '12px',
            width: '320px',
            boxShadow: '0 8px 32px rgba(0,0,0,0.2)',
          }}>
            <h4 style={{ margin: '0 0 16px', fontSize: '16px', color: '#333' }}>
              保存录制
            </h4>
            <input
              type="text"
              value={recordingName}
              onChange={(e) => setRecordingName(e.target.value)}
              placeholder="输入录制名称（可选）"
              autoFocus
              style={{
                width: '100%',
                padding: '10px 12px',
                border: '1px solid #e0e0e0',
                borderRadius: '8px',
                fontSize: '14px',
                marginBottom: '16px',
                boxSizing: 'border-box',
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirmSave();
              }}
            />
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button
                onClick={handleCancelSave}
                style={{
                  padding: '8px 16px',
                  background: '#f5f5f5',
                  color: '#666',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                取消
              </button>
              <button
                onClick={handleConfirmSave}
                style={{
                  padding: '8px 16px',
                  background: '#1565c0',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.5; transform: scale(1.1); }
        }
      `}</style>
    </div>
  );
};
