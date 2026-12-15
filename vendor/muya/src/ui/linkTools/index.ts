import type { VNode } from 'snabbdom';
import type Format from '../../block/base/format';
import type { Muya } from '../../muya';
import type { IBaseOptions } from '../types';
import { h, patch } from '../../utils/snabbdom';
import BaseFloat from '../baseFloat';
import iconsConfig from './config';

import './index.css';

type LinkToolIcon = typeof iconsConfig[number];

interface ILinkInfo {
    href?: string | null;
    text?: string;
    raw?: string;
    range?: { start: number; end: number } | null;
    [key: string]: unknown;
}

interface ILinkToolsOptions extends IBaseOptions {
    jumpClick?: (linkInfo: ILinkInfo | null) => void;
}

interface ILinkToolsEventPayload {
    reference: HTMLElement | null;
    linkInfo?: ILinkInfo | null;
    block?: Format | null;
}

const defaultOptions = {
    placement: 'bottom' as const,
    offsetOptions: {
        mainAxis: 5,
        crossAxis: 0,
        alignmentAxis: 0,
    },
    showArrow: false,
};

class LinkTools extends BaseFloat {
    static pluginName = 'linkTools';

    public override options!: ILinkToolsOptions;
    private _oldVNode: VNode | null = null;
    private _linkInfo: ILinkInfo | null = null;
    private _linkBlock: Format | null = null;
    private _icons: LinkToolIcon[] = iconsConfig;
    private _hideTimer: ReturnType<typeof setTimeout> | null = null;
    private _linkContainer: HTMLElement;

    constructor(muya: Muya, options: Partial<ILinkToolsOptions> = {}) {
        super(muya, 'mu-link-tools', Object.assign({}, defaultOptions, options));
        const linkContainer = (this._linkContainer = document.createElement('div'));
        this.container!.appendChild(linkContainer);
        // Add a per-instance class on the floatBox so the parent
        // `.mu-float-wrapper` is identifiable in DOM and reachable by
        // `.mu-float-wrapper.mu-link-tools-container { … }` selectors.
        this.floatBox!.classList.add('mu-link-tools-container');
        this.listen();
    }

    override listen() {
        const { eventCenter } = this.muya;
        super.listen();
        eventCenter.subscribe('muya-link-tools', ({ reference, linkInfo, block }: ILinkToolsEventPayload) => {
            if (reference) {
                if (this._hideTimer)
                    clearTimeout(this._hideTimer);
                this._linkInfo = linkInfo ?? null;
                this._linkBlock = block ?? null;
                setTimeout(() => {
                    if (!this.muya.domNode.isConnected || !reference.isConnected)
                        return;
                    this.show(reference);
                    this.render();
                }, 0);
            }
            else {
                if (this._hideTimer)
                    clearTimeout(this._hideTimer);

                this._hideTimer = setTimeout(() => {
                    this.hide();
                }, 500);
            }
        });

        const mouseOverHandler = () => {
            if (this._hideTimer)
                clearTimeout(this._hideTimer);
        };

        const mouseOutHandler = () => {
            this.hide();
        };

        eventCenter.attachDOMEvent(this.container!, 'mouseover', mouseOverHandler);
        eventCenter.attachDOMEvent(this.container!, 'mouseleave', mouseOutHandler);
    }

    render() {
        const { _icons: icons, _oldVNode: oldVNode, _linkContainer: linkContainer } = this;
        const readOnly = this.muya.domNode.getAttribute('aria-readonly') === 'true';
        const children = icons.filter(i => !readOnly || i.type === 'jump').map((i) => {
            let icon: VNode | undefined;
            let iconWrapperSelector: string | undefined;
            if (i.icon) {
                // SVG icon Asset
                iconWrapperSelector = 'div.icon-wrapper';
                icon = h(
                    'i.icon',
                    h(
                        'i.icon-inner',
                        {
                            style: {
                                'background': `url(${i.icon}) no-repeat`,
                                'background-size': '100%',
                            },
                        },
                        '',
                    ),
                );
            }
            const iconWrapper = h(iconWrapperSelector ?? 'div.icon-wrapper', icon);
            const itemSelector = `li.item.${i.type}`;

            return h(
                itemSelector,
                {
                    attrs: { role: 'button', tabindex: '0', title: this.muya.i18n.t(i.label) },
                    on: {
                        click: (event: Event) => {
                            this.selectItem(event, i);
                        },
                        keydown: (event: KeyboardEvent) => {
                            if (event.key === 'Enter' || event.key === ' ')
                                this.selectItem(event, i);
                        },
                    },
                },
                [iconWrapper, h('span', this.muya.i18n.t(i.label))],
            );
        });

        const vnode = h('div.link-details', [
            h('div.link-url', this._linkInfo?.href ?? ''),
            h('ul', children),
            h('div.link-hint', this.muya.i18n.t('Ctrl/Cmd + click to open')),
        ]);

        if (oldVNode)
            patch(oldVNode, vnode);
        else
            patch(linkContainer, vnode);

        this._oldVNode = vnode;
    }

    selectItem(event: Event, item: LinkToolIcon) {
        event.preventDefault();
        event.stopPropagation();
        if (item.type !== 'jump' && this.muya.domNode.getAttribute('aria-readonly') === 'true')
            return;
        switch (item.type) {
            case 'edit': {
                const range = this._linkInfo?.range;
                if (range && this._linkBlock)
                    this._linkBlock.setCursor(range.start, range.end, true);
                this.hide();
                break;
            }
            case 'unlink': {
                const block = this._linkBlock;
                const linkInfo = this._linkInfo;
                if (block && linkInfo && linkInfo.range) {
                    block.unlink({
                        range: linkInfo.range,
                        text: linkInfo.text ?? '',
                    });
                }
                this.hide();
                break;
            }

            case 'jump':
                this.options.jumpClick?.(this._linkInfo);
                this.hide();
                break;
        }
    }
}

export default LinkTools;
