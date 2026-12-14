const ELEMENT_NAME = 'sitmun-template-race-probe';
const CONTROL_CLASS = 'tc-ctl-sitmun-template-race-probe';
const PARTIAL_NAME = `${CONTROL_CLASS}-table`;

let WebComponentControl: typeof import('api-sitna/TC/control/WebComponentControl.js').default;

describe('SITNA WebComponentControl template registration', () => {
  beforeAll(async () => {
    (globalThis as any).SITNA_BASE_URL = '/';
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: false,
      json: async () => []
    }) as unknown as typeof fetch;
    ({ default: WebComponentControl } = await import(
      'api-sitna/TC/control/WebComponentControl.js'
    ));

    class TemplateRaceProbe extends WebComponentControl {}
    if (!customElements.get(ELEMENT_NAME)) {
      customElements.define(ELEMENT_NAME, TemplateRaceProbe);
    }
  });

  it('waits for partial registration across concurrent renders', async () => {
    const control = document.createElement(ELEMENT_NAME) as InstanceType<
      typeof WebComponentControl
    > & {
      CLASS: string;
    };
    control.CLASS = CONTROL_CLASS;
    control.template = {
      [CONTROL_CLASS]: {
        compiler: [8, '>= 4.3.0'],
        main: (container: any, context: unknown, helpers: unknown, partials: any, data: unknown) =>
          container.invokePartial(partials[PARTIAL_NAME], context, {
            name: PARTIAL_NAME,
            data,
            helpers,
            partials,
            decorators: container.decorators
          }),
        usePartial: true,
        useData: true
      },
      [PARTIAL_NAME]: {
        compiler: [8, '>= 4.3.0'],
        main: () => '<table>partial ready</table>',
        useData: true
      }
    };

    const rendered = await Promise.all([
      control.getRenderedHtml(CONTROL_CLASS, {}),
      control.getRenderedHtml(CONTROL_CLASS, {})
    ]);

    expect(rendered).toEqual([
      '<table>partial ready</table>',
      '<table>partial ready</table>'
    ]);
  });
});
