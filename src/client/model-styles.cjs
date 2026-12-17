'use strict';
/** Scoped styles for the three-tab NUAA model dialog. */

const modalCss = `
.nuaa-models-modal-root{box-sizing:border-box;pointer-events:auto;position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:max(24px,var(--dsh-frame-overlay-top,24px)) 24px;}
.nuaa-models-mask{position:absolute;inset:var(--dsh-frame-chrome-top,0px) 0 0;background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur);}
.nuaa-models-dialog{box-sizing:border-box;position:relative;z-index:1;display:flex;flex-direction:column;width:min(780px,100%);max-height:min(760px,100%);overflow:hidden;border:0;border-radius:var(--dsw-radius-panel);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent);font-family:inherit;}
.nuaa-models-dialog:focus{outline:none;}
.nuaa-models-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:22px 24px 8px;flex:none;}
.nuaa-models-title{margin:0;font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary);}
.nuaa-models-close{box-sizing:border-box;flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font-size:20px;line-height:1;cursor:pointer;}
.nuaa-models-close:hover{background:var(--dsw-alias-interactive-bg-hover);}
.nuaa-models-close:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.nuaa-models-tabs{display:flex;align-items:stretch;gap:22px;padding:0 24px;border-bottom:0.5px solid var(--dsw-alias-border-l2);flex:none;}
.nuaa-models-tab{position:relative;display:inline-flex;align-items:center;height:34px;padding:0 1px;border:none;border-radius:0;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap;}
@media (hover:hover){.nuaa-models-tab:hover:not(:disabled){color:var(--dsw-alias-label-primary);}}
.nuaa-models-tab::after{content:"";position:absolute;left:1px;right:1px;bottom:-0.5px;height:2px;border-radius:1px;background:transparent;}
.nuaa-models-tab-active{color:var(--dsw-alias-label-primary);font-weight:500;}
.nuaa-models-tab-active::after{background:var(--dsw-alias-label-primary);}
.nuaa-models-tab:focus-visible{outline:none;border-radius:var(--dsw-radius-xs);box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.nuaa-models-tab:disabled{opacity:.4;cursor:not-allowed;}
.nuaa-models-panel{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:hidden;}
.nuaa-models-description{margin:0;padding:12px 24px 0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;flex:none;}
.nuaa-models-toolbar{display:flex;align-items:center;gap:8px;padding:14px 24px 8px;flex:none;}
.nuaa-models-search{box-sizing:border-box;flex:1;height:32px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;outline:none;}
.nuaa-models-search::placeholder{color:var(--dsw-alias-label-caption);}
.nuaa-models-search:focus-visible{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary);}
.nuaa-models-list{flex:1 1 auto;min-height:0;overflow-y:auto;padding:4px 16px 8px;margin:0 8px;}
.nuaa-models-group + .nuaa-models-group{margin-top:6px;}
.nuaa-models-group-title{margin:0;padding:6px 8px 4px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-weight:500;}
.nuaa-models-row{display:flex;align-items:flex-start;gap:10px;padding:7px 8px;border-radius:var(--dsw-radius-md);cursor:pointer;}
@media (hover:hover){.nuaa-models-row:hover{background:var(--dsw-alias-interactive-bg-hover);}}
.nuaa-models-checkbox{position:relative;display:inline-flex;flex:none;width:16px;height:16px;margin-top:2px;}
.nuaa-models-checkbox input{appearance:none;-webkit-appearance:none;box-sizing:border-box;flex:none;width:16px;height:16px;margin:0;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-1);cursor:inherit;}
.nuaa-models-checkbox input:checked{border-color:var(--dsw-alias-button-primary-fill);background:var(--dsw-alias-button-primary-fill);}
.nuaa-models-checkbox input:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.nuaa-models-checkbox input:disabled{opacity:.5;cursor:default;}
.nuaa-models-checkmark{position:absolute;left:2px;top:2px;width:12px;height:12px;pointer-events:none;opacity:0;color:var(--dsw-alias-label-primary-foreground);}
.nuaa-models-checkbox input:checked + .nuaa-models-checkmark{opacity:1;}
.nuaa-models-copy{display:flex;flex-direction:column;min-width:0;flex:1;}
.nuaa-models-name{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary);}
.nuaa-models-id{margin-top:1px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere;}
.nuaa-models-badge{display:inline-flex;align-self:flex-start;margin-top:3px;padding:1px 6px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:14px;white-space:nowrap;}
.nuaa-models-badge-warn{color:var(--dsw-alias-state-error-primary);}
.nuaa-models-message{margin:0;padding:0 24px 8px;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;flex:none;}
.nuaa-models-info{margin:0 24px 8px;padding:8px 10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;flex:none;}
.nuaa-models-note{margin:0;padding:8px 24px 0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;flex:none;}
.nuaa-models-footer{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-top:8px;padding:12px 24px 20px;border-top:0.5px solid var(--dsw-alias-border-l2);flex:none;}
.nuaa-models-footer-left{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;}
.nuaa-models-footer-actions{display:flex;align-items:center;gap:8px;margin-left:auto;}
.nuaa-models-count{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;white-space:nowrap;}
.nuaa-models-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap;}
@media (hover:hover){.nuaa-models-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}}
.nuaa-models-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.nuaa-models-btn:disabled{opacity:.4;cursor:not-allowed;}
.nuaa-models-btn-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);}
@media (hover:hover){.nuaa-models-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);}}
.nuaa-models-btn-outline{box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l3);}
.nuaa-models-btn[aria-pressed="true"]{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);}
.nuaa-models-empty{padding:16px 8px;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px;}
.nuaa-models-status{padding:16px 24px;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px;}
.nuaa-models-select{box-sizing:border-box;height:32px;min-width:0;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:20px;outline:none;}
.nuaa-models-select:focus-visible,.nuaa-models-number:focus-visible{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary);}
.nuaa-models-select:disabled,.nuaa-models-number:disabled{opacity:.55;cursor:not-allowed;}
.nuaa-models-number{box-sizing:border-box;width:100%;min-width:0;height:30px;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;text-align:right;font-variant-numeric:tabular-nums;outline:none;}
.nuaa-models-number[aria-invalid="true"]{border-color:var(--dsw-alias-state-error-primary);}
.nuaa-settings-reasoning{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 24px 0;flex:none;}
.nuaa-settings-reasoning-copy{display:flex;flex-direction:column;gap:2px;min-width:0;}
.nuaa-settings-label{color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px;font-weight:500;}
.nuaa-settings-hint{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;}
.nuaa-settings-reasoning .nuaa-models-select{flex:none;width:120px;}
.nuaa-settings-grid{display:grid;grid-template-columns:minmax(0,1fr) 128px 128px 152px;align-items:center;gap:8px;}
.nuaa-settings-head{padding:8px 8px 4px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-weight:500;}
.nuaa-settings-numcol{width:100%;min-width:0;}
.nuaa-settings-head .nuaa-settings-numcol{text-align:right;}
.nuaa-settings-actioncol{justify-self:stretch;}
.nuaa-settings-actions{display:flex;align-items:center;justify-content:flex-end;gap:4px;}
.nuaa-settings-lock-meta{margin:0;padding:8px 24px 0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;flex:none;overflow-wrap:anywhere;}
.nuaa-settings-item{padding:2px 0;}
.nuaa-settings-row{padding:6px 8px;border-radius:var(--dsw-radius-md);}
@media (hover:hover){.nuaa-settings-row:hover{background:var(--dsw-alias-interactive-bg-hover);}}
.nuaa-settings-modelcol{display:flex;flex-direction:column;min-width:0;}
.nuaa-settings-modelcol .nuaa-models-name{font-size:13px;line-height:18px;}
.nuaa-settings-error{margin:0 8px 4px;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px;}
.nuaa-price-list{padding:4px 16px 8px;}
.nuaa-price-table{width:100%;border-collapse:separate;border-spacing:0;font-size:12px;}
.nuaa-price-table th{position:sticky;top:0;z-index:1;padding:6px;background:var(--dsw-alias-bg-layer-2);border-bottom:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-weight:500;text-align:left;white-space:nowrap;}
.nuaa-price-table td{padding:7px 6px;border-bottom:0.5px solid var(--dsw-alias-border-l1);vertical-align:middle;}
.nuaa-price-row:last-child td{border-bottom:none;}
.nuaa-price-name{display:block;color:var(--dsw-alias-label-primary);font-size:12px;line-height:16px;}
.nuaa-price-row .nuaa-models-id{display:block;margin-top:1px;font-size:10px;line-height:14px;}
.nuaa-price-schedule{display:block;margin-top:2px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:14px;}
.nuaa-price-schedule-btn{box-sizing:border-box;width:100%;padding:2px 4px;border:0.5px solid transparent;border-radius:var(--dsw-radius-xs);background:transparent;font:inherit;font-size:10px;line-height:14px;text-align:left;cursor:pointer;}
@media (hover:hover){.nuaa-price-schedule-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);}}
.nuaa-price-schedule-btn:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.nuaa-price-schedule-btn:disabled{opacity:.5;cursor:not-allowed;}
.nuaa-price-number{text-align:right!important;font-variant-numeric:tabular-nums;white-space:nowrap;}
.nuaa-pricebook-section{display:flex;flex-direction:column;gap:8px;margin-top:6px;padding:12px 0 4px;border-top:0.5px solid var(--dsw-alias-border-l2);}
.nuaa-pricebook-meta{margin:0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;overflow-wrap:anywhere;}
.nuaa-pricebook-notice{margin:0;padding:6px 10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;}
.nuaa-pricebook-error{margin:0;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px;}
.nuaa-pricebook-table{min-width:940px;}
.nuaa-pricebook-select{width:100%;min-width:110px;height:28px;font-size:11px;}
.nuaa-pricebook-input{box-sizing:border-box;width:100%;min-width:84px;height:28px;padding:0 6px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;line-height:18px;outline:none;}
.nuaa-pricebook-input::placeholder{color:var(--dsw-alias-label-caption);}
.nuaa-pricebook-input:focus-visible{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary);}
.nuaa-pricebook-input:disabled{opacity:.55;cursor:not-allowed;}
.nuaa-pricebook-input[aria-invalid="true"]{border-color:var(--dsw-alias-state-error-primary);}
.nuaa-pricebook-price{width:78px;min-width:70px;}
.nuaa-pricebook-error-row td{padding:2px 6px 8px;border-bottom:0.5px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px;}
.nuaa-price-base{display:flex;flex-direction:column;gap:4px;margin-top:8px;padding-top:12px;border-top:0.5px solid var(--dsw-alias-border-l2);}
.nuaa-pricing-scroll{padding-top:8px;}
.nuaa-price-meta{margin:14px 0 2px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;}
.nuaa-usage-section{display:flex;flex-direction:column;gap:8px;padding:0 0 4px;}
.nuaa-usage-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;}
.nuaa-usage-head-copy{display:flex;flex-direction:column;gap:2px;min-width:min(320px,100%);flex:1 1 320px;}
.nuaa-usage-title{margin:0;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-weight:500;}
.nuaa-usage-hint{margin:0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;}
.nuaa-usage-controls{display:flex;align-items:center;flex-wrap:wrap;gap:8px;flex:none;}
.nuaa-usage-model-label{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;}
.nuaa-usage-model-label>span{flex:none;}
.nuaa-usage-model-select{max-width:220px;}
.nuaa-usage-monitor{margin:0;padding:7px 10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;overflow-wrap:anywhere;}
.nuaa-usage-empty{margin:0;padding:10px 0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;}
.nuaa-usage-summary{display:flex;align-items:center;flex-wrap:wrap;gap:4px 14px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;font-variant-numeric:tabular-nums;}
.nuaa-usage-chart{margin:0;padding:8px 10px 6px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);}
.nuaa-usage-chart svg{display:block;width:100%;height:96px;}
.nuaa-usage-bar{fill:var(--dsw-alias-state-business-primary, #5b5bd6);}
.nuaa-usage-bar-peak{fill:var(--dsw-alias-state-warning-primary, #d97706);}
.nuaa-usage-chart-caption{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 12px;margin-top:5px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px;}
.nuaa-usage-legend{display:inline-flex;align-items:center;gap:10px;flex:none;}
.nuaa-usage-legend-item{position:relative;padding-left:11px;}
.nuaa-usage-legend-item::before{content:"";position:absolute;left:0;top:4px;width:7px;height:7px;border-radius:2px;background:var(--dsw-alias-state-business-primary, #5b5bd6);}
.nuaa-usage-legend-peak::before{background:var(--dsw-alias-state-warning-primary, #d97706);}
.nuaa-usage-subtitle{margin:8px 0 0;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;font-weight:500;}
.nuaa-usage-table-wrap{overflow-x:auto;}
.nuaa-usage-table{min-width:560px;}
.nuaa-usage-factor{display:block;margin-top:1px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:13px;font-weight:400;}
.nuaa-usage-slot-info{display:block;margin-top:2px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:14px;}
.nuaa-usage-status,.nuaa-usage-rmse{display:block;font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary);white-space:nowrap;}
.nuaa-usage-warn{display:block;margin-top:1px;color:var(--dsw-alias-state-error-primary);font-size:10px;line-height:14px;}
.nuaa-usage-warn-note{margin:0;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px;}
.nuaa-usage-formula{margin:2px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;}
.nuaa-usage-note{margin:0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;}
.nuaa-schedule-entry{max-width:260px;height:auto;min-height:28px;padding:4px 8px;line-height:16px;text-align:left;white-space:normal;}
.nuaa-schedule-page{display:flex;flex-direction:column;gap:10px;flex:1 1 auto;min-height:0;overflow-y:auto;padding:14px 24px 12px;}
.nuaa-schedule-head{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;}
.nuaa-schedule-head-copy{display:flex;flex-direction:column;gap:2px;min-width:0;}
.nuaa-schedule-title{margin:0;color:var(--dsw-alias-label-primary);font-size:15px;line-height:22px;font-weight:500;outline:none;}
.nuaa-schedule-title:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));border-radius:var(--dsw-radius-xs);}
.nuaa-schedule-desc{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;}
.nuaa-schedule-current{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere;}
.nuaa-schedule-factor{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;}
.nuaa-schedule-label{color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;font-weight:500;}
.nuaa-schedule-factor-input{width:96px;flex:none;}
.nuaa-schedule-days{display:flex;align-items:center;flex-wrap:wrap;gap:6px;}
.nuaa-schedule-day{box-sizing:border-box;height:30px;padding:0 11px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;}
@media (hover:hover){.nuaa-schedule-day:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}}
.nuaa-schedule-day:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.nuaa-schedule-day-active{border-color:var(--dsw-alias-button-primary-fill);background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);}
@media (hover:hover){.nuaa-schedule-day-active:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground);}}
.nuaa-schedule-day:disabled{opacity:.5;cursor:not-allowed;}
.nuaa-schedule-day-panel{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);}
.nuaa-schedule-day-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.nuaa-schedule-day-title{margin:0;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;font-weight:500;}
.nuaa-schedule-range{display:flex;align-items:center;flex-wrap:wrap;gap:6px;}
.nuaa-clock-trigger{box-sizing:border-box;display:inline-flex;align-items:center;gap:5px;height:30px;min-width:112px;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;cursor:pointer;}
@media (hover:hover){.nuaa-clock-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}}
.nuaa-clock-trigger:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.nuaa-clock-trigger-active{border-color:var(--dsw-alias-state-business-primary);}
.nuaa-clock-trigger:disabled{opacity:.55;cursor:not-allowed;}
.nuaa-clock-icon{width:14px;height:14px;flex:none;color:var(--dsw-alias-label-tertiary);}
.nuaa-clock-value{white-space:nowrap;}
.nuaa-schedule-dash{color:var(--dsw-alias-label-tertiary);font-size:12px;}
.nuaa-schedule-error{margin:0;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px;}
.nuaa-schedule-preview{margin:0;padding:6px 8px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;overflow-wrap:anywhere;}
.nuaa-clock-layer{box-sizing:border-box;position:fixed;inset:0;z-index:1210;display:flex;align-items:center;justify-content:center;padding:24px;}
.nuaa-clock-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);}
.nuaa-clock-popover{box-sizing:border-box;position:relative;z-index:1;display:flex;flex-direction:column;gap:10px;width:min(286px,100%);padding:14px;border-radius:var(--dsw-radius-panel);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent);}
.nuaa-clock-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;}
.nuaa-clock-title{font-size:13px;line-height:18px;font-weight:500;}
.nuaa-clock-preview{font-size:18px;line-height:24px;font-variant-numeric:tabular-nums;}
.nuaa-clock-face{position:relative;width:190px;height:190px;margin:2px auto;border:0.5px solid var(--dsw-alias-border-l2);border-radius:50%;background:var(--dsw-alias-bg-layer-1);}
.nuaa-clock-number{box-sizing:border-box;position:absolute;width:30px;height:30px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:30px;text-align:center;transform:translate(-50%,-50%);cursor:pointer;font-variant-numeric:tabular-nums;}
@media (hover:hover){.nuaa-clock-number:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}}
.nuaa-clock-number:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.nuaa-clock-number-active{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);}
@media (hover:hover){.nuaa-clock-number-active:hover{background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground);}}
.nuaa-clock-center{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:14px;pointer-events:none;}
.nuaa-clock-controls{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;}
.nuaa-clock-ampm{display:inline-flex;align-items:center;gap:4px;}
.nuaa-clock-ampm-btn{box-sizing:border-box;height:26px;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:18px;cursor:pointer;}
.nuaa-clock-ampm-btn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));}
.nuaa-clock-ampm-active{border-color:var(--dsw-alias-button-primary-fill);background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);}
.nuaa-clock-manual{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;}
.nuaa-clock-input{box-sizing:border-box;width:62px;height:28px;padding:0 6px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;text-align:right;outline:none;}
.nuaa-clock-input:focus-visible{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary);}
.nuaa-clock-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:6px;}
.nuaa-clock-end-active{border-color:var(--dsw-alias-button-primary-fill);background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);}
@media (max-width:640px){
  .nuaa-models-header,.nuaa-models-toolbar,.nuaa-models-footer,.nuaa-models-tabs{padding-left:16px;padding-right:16px;}
  .nuaa-models-description,.nuaa-models-note,.nuaa-models-message,.nuaa-models-status,.nuaa-settings-reasoning,.nuaa-settings-lock-meta{padding-left:16px;padding-right:16px;}
  .nuaa-models-info{margin-left:16px;margin-right:16px;}
  .nuaa-models-list{margin:0;padding-left:8px;padding-right:8px;}
  .nuaa-settings-head{display:none;}
  .nuaa-settings-row{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px 8px;}
  .nuaa-settings-row .nuaa-settings-modelcol{grid-column:1/-1;}
  .nuaa-settings-row .nuaa-settings-actioncol{grid-column:1/-1;justify-self:end;}
  .nuaa-usage-controls{width:100%;}
  .nuaa-usage-model-label{flex:1 1 180px;min-width:0;}
  .nuaa-usage-model-select{flex:1;max-width:none;min-width:0;}
  .nuaa-settings-reasoning{flex-wrap:wrap;gap:6px 12px;}
  .nuaa-schedule-page{padding-left:16px;padding-right:16px;}
  .nuaa-schedule-entry{max-width:none;}
  .nuaa-schedule-range .nuaa-clock-trigger{flex:1 1 108px;}
  .nuaa-schedule-range .nuaa-models-btn{flex:none;}
}
`;

module.exports = { modalCss };
