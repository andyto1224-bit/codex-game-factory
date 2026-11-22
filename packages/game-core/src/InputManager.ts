export type DefaultAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'primary'
  | 'confirm'
  | 'cancel'
  | 'pause'
  | 'restart'
  | 'mute'
  | 'fullscreen';

export const DEFAULT_KEY_BINDINGS: Readonly<Record<DefaultAction, readonly string[]>> = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  primary: ['Space'],
  confirm: ['Enter', 'NumpadEnter', 'Space'],
  cancel: ['Escape'],
  pause: ['Escape', 'KeyP'],
  restart: ['KeyR'],
  mute: ['KeyM'],
  fullscreen: ['KeyF'],
};

export interface PointerState {
  readonly clientX: number;
  readonly clientY: number;
  readonly isDown: boolean;
  readonly button: number;
  readonly pointerType: 'mouse' | 'touch' | 'pen';
}

export interface InputManagerOptions<Action extends string = DefaultAction> {
  /** 键盘监听目标，默认 window；在无 DOM 的 Node 测试环境可不传或传自定义 EventTarget。 */
  keyboardTarget?: EventTarget | null;
  /** 指针与滚轮监听目标（通常为游戏 canvas），用于屏蔽右键菜单与滚轮滚屏。 */
  pointerTarget?: EventTarget | null;
  /** 动作到物理键码（KeyboardEvent.code）的映射；使用 code 免疫中文输入法与大小写影响。 */
  bindings?: Readonly<Record<Action, readonly string[]>>;
  /** 需要阻止浏览器默认滚动行为的物理键码列表。 */
  preventScrollCodes?: readonly string[];
}

const DEFAULT_PREVENT_SCROLL = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/**
 * PC 优先键鼠/触控统一输入管理器：
 * - 基于物理键码 event.code，避免中文输入法吞键；
 * - 拦截方向键/空格/滚轮/右键默认行为，防止 iframe 外层网页滚动；
 * - 窗口失焦或切后台时自动清空按住状态，避免卡键。
 */
export class InputManager<Action extends string = DefaultAction> {
  private readonly downCodes = new Set<string>();
  private readonly pressedCodes = new Set<string>();
  private readonly releasedCodes = new Set<string>();
  private readonly bindings = new Map<Action, readonly string[]>();
  private readonly preventScroll: ReadonlySet<string>;
  private readonly keyTarget: EventTarget | null;
  private readonly ptrTarget: EventTarget | null;
  private pointerState: PointerState = { clientX: 0, clientY: 0, isDown: false, button: 0, pointerType: 'mouse' };
  private wheelDeltaY = 0;
  private destroyed = false;

  constructor(options: InputManagerOptions<Action> = {}) {
    this.keyTarget = options.keyboardTarget === undefined
      ? (typeof window === 'undefined' ? null : window)
      : options.keyboardTarget;
    this.ptrTarget = options.pointerTarget ?? null;
    this.preventScroll = new Set(options.preventScrollCodes ?? DEFAULT_PREVENT_SCROLL);

    const initialBindings = (options.bindings ?? DEFAULT_KEY_BINDINGS) as Readonly<Record<Action, readonly string[]>>;
    for (const [action, codes] of Object.entries(initialBindings) as [Action, readonly string[]][]) {
      this.bindings.set(action, [...codes]);
    }

    this.keyTarget?.addEventListener('keydown', this.onKeyDown as EventListener);
    this.keyTarget?.addEventListener('keyup', this.onKeyUp as EventListener);
    this.keyTarget?.addEventListener('blur', this.clearState);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility);
    }
    this.ptrTarget?.addEventListener('pointerdown', this.onPointerDown as EventListener);
    this.ptrTarget?.addEventListener('pointermove', this.onPointerMove as EventListener);
    this.ptrTarget?.addEventListener('pointerup', this.onPointerUp as EventListener);
    this.ptrTarget?.addEventListener('pointercancel', this.onPointerUp as EventListener);
    this.ptrTarget?.addEventListener('contextmenu', this.onContextMenu);
    this.ptrTarget?.addEventListener('wheel', this.onWheel as EventListener, { passive: false });
  }

  /** 当前指针状态快照（包含最近一次输入设备类型 mouse/touch/pen）。 */
  get pointer(): Readonly<PointerState> {
    return this.pointerState;
  }

  /** 本帧累积的滚轮纵向增量（endFrame 后归零）。 */
  get wheel(): number {
    return this.wheelDeltaY;
  }

  /** 动态重绑定某个动作的物理键码集合。 */
  setBinding(action: Action, codes: readonly string[]): void {
    this.bindings.set(action, [...codes]);
  }

  /** 查询动作是否处于持续按住状态。 */
  isActionDown(action: Action): boolean {
    const codes = this.bindings.get(action);
    return Boolean(codes?.some((code) => this.downCodes.has(code)));
  }

  /** 查询动作是否在本帧刚刚按下（需配合每帧末尾调用 endFrame，或消费瞬时事件）。 */
  justPressed(action: Action): boolean {
    const codes = this.bindings.get(action);
    return Boolean(codes?.some((code) => this.pressedCodes.has(code)));
  }

  /** 查询动作是否在本帧刚刚松开。 */
  justReleased(action: Action): boolean {
    const codes = this.bindings.get(action);
    return Boolean(codes?.some((code) => this.releasedCodes.has(code)));
  }

  /** 直接按物理键码（如 'KeyW'）查询按住状态。 */
  isCodeDown(code: string): boolean {
    return this.downCodes.has(code);
  }

  /** 计算归一化二维移动向量（WASD / 方向键），斜向长度恒 <= 1，防止斜走加速。 */
  getMoveAxis(
    axes: { up: Action; down: Action; left: Action; right: Action } = {
      up: 'up' as Action,
      down: 'down' as Action,
      left: 'left' as Action,
      right: 'right' as Action,
    },
  ): { x: number; y: number } {
    const rawX = (this.isActionDown(axes.right) ? 1 : 0) - (this.isActionDown(axes.left) ? 1 : 0);
    const rawY = (this.isActionDown(axes.down) ? 1 : 0) - (this.isActionDown(axes.up) ? 1 : 0);
    if (rawX !== 0 && rawY !== 0) {
      const inv = Math.SQRT1_2;
      return { x: rawX * inv, y: rawY * inv };
    }
    return { x: rawX, y: rawY };
  }

  /** 通过视口提供的转换函数将当前屏幕指针映射到安全区世界坐标。 */
  getWorldPointer(screenToWorld: (clientX: number, clientY: number) => { x: number; y: number }): { x: number; y: number } {
    return screenToWorld(this.pointerState.clientX, this.pointerState.clientY);
  }

  /** 每帧逻辑更新末尾调用，清理本帧瞬时按下/抬起与滚轮增量。 */
  endFrame(): void {
    this.pressedCodes.clear();
    this.releasedCodes.clear();
    this.wheelDeltaY = 0;
  }

  /** 清空全部持续按键与指针按下状态（切屏、暂停或窗口失焦时安全复位）。 */
  readonly clearState = (): void => {
    this.downCodes.clear();
    this.pressedCodes.clear();
    this.releasedCodes.clear();
    this.wheelDeltaY = 0;
    if (this.pointerState.isDown) {
      this.pointerState = { ...this.pointerState, isDown: false };
    }
  };

  /** 移除全部 DOM 监听并释放状态。 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearState();
    this.keyTarget?.removeEventListener('keydown', this.onKeyDown as EventListener);
    this.keyTarget?.removeEventListener('keyup', this.onKeyUp as EventListener);
    this.keyTarget?.removeEventListener('blur', this.clearState);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
    this.ptrTarget?.removeEventListener('pointerdown', this.onPointerDown as EventListener);
    this.ptrTarget?.removeEventListener('pointermove', this.onPointerMove as EventListener);
    this.ptrTarget?.removeEventListener('pointerup', this.onPointerUp as EventListener);
    this.ptrTarget?.removeEventListener('pointercancel', this.onPointerUp as EventListener);
    this.ptrTarget?.removeEventListener('contextmenu', this.onContextMenu);
    this.ptrTarget?.removeEventListener('wheel', this.onWheel as EventListener);
  }

  private isEditableElement(target: EventTarget | null): boolean {
    if (!target || typeof target !== 'object' || !('tagName' in target)) return false;
    const tag = String((target as { tagName: unknown }).tagName).toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.isEditableElement(event.target)) return;
    const { code } = event;
    if (this.preventScroll.has(code)) event.preventDefault();
    if (!event.repeat && !this.downCodes.has(code)) {
      this.pressedCodes.add(code);
    }
    this.downCodes.add(code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (this.destroyed) return;
    const { code } = event;
    if (this.downCodes.delete(code)) {
      this.releasedCodes.add(code);
    }
  };

  private readonly onVisibility = (): void => {
    if (typeof document !== 'undefined' && document.hidden) this.clearState();
  };

  private normalizePointerType(type: string | undefined): 'mouse' | 'touch' | 'pen' {
    if (type === 'touch' || type === 'pen') return type;
    return 'mouse';
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed) return;
    this.pointerState = {
      clientX: event.clientX ?? 0,
      clientY: event.clientY ?? 0,
      isDown: true,
      button: event.button ?? 0,
      pointerType: this.normalizePointerType(event.pointerType),
    };
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed) return;
    this.pointerState = {
      ...this.pointerState,
      clientX: event.clientX ?? 0,
      clientY: event.clientY ?? 0,
      pointerType: this.normalizePointerType(event.pointerType),
    };
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    this.pointerState = {
      ...this.pointerState,
      clientX: event.clientX ?? this.pointerState.clientX,
      clientY: event.clientY ?? this.pointerState.clientY,
      isDown: false,
    };
  };

  private readonly onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (this.destroyed) return;
    event.preventDefault();
    if (Number.isFinite(event.deltaY)) this.wheelDeltaY += event.deltaY;
  };
}
