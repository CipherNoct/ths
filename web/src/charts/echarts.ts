// ECharts 按需注册（控制打包体积）
import * as echarts from 'echarts/core';
import {
  CandlestickChart, LineChart, BarChart, HeatmapChart, TreemapChart, GaugeChart,
} from 'echarts/charts';
import {
  GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, AxisPointerComponent,
  MarkLineComponent, MarkPointComponent, GraphicComponent, TitleComponent, VisualMapComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  CandlestickChart, LineChart, BarChart, HeatmapChart, TreemapChart, GaugeChart,
  GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, AxisPointerComponent,
  MarkLineComponent, MarkPointComponent, GraphicComponent, TitleComponent, VisualMapComponent,
  CanvasRenderer,
]);

export { echarts };
