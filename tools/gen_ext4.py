# -*- coding: utf-8 -*-
"""Generate V3.5 algo_ext4 dispatch arms + metadata entries (300 additional algorithms)."""
import io, json, re

A = []
def add(group, name, en, icon, minin, out, example, desc, defaults, arm):
    A.append(dict(group=group, name=name, en=en, icon=icon, minin=minin, out=out,
                  example=example, desc=desc, defaults=defaults, arm=arm))

def fmt_defaults(d):
    return json.dumps(d, ensure_ascii=False, separators=(',', ':'))

# ============================ SIGNAL (60) ============================
def s4(name, en, outn, example, desc, defaults, kind):
    add('signal', name, en, 'sig3', 1, outn, example, desc, defaults, 'crate::algo_ext4::sig4(s, p, %d)' % kind)

ma = [
 ('SMA 简单移动平均线','Simple Moving Average',0,20,'Σ_{j=0..n-1} x_{t-j}/n','因果简单移动平均（SMA）：窗口内可用样本的算术平均。'),
 ('EMA 指数移动平均线','Exponential Moving Average',1,20,'αx_t+(1-α)EMA_{t-1}, α=2/(n+1)','指数移动平均（EMA），α=2/(window+1)，首值以 x_0 初始化。'),
 ('WMA 加权移动平均线','Weighted Moving Average',2,20,'Σ(j+1)x_{t-j}/Σ(j+1)','线性递增权重移动平均，近期样本权重更高。'),
 ('DEMA 双重指数均线','Double EMA',3,20,'2·EMA(n)−EMA(EMA(n))','双重指数平滑组合，减少 EMA 的滞后。'),
 ('TEMA 三重指数均线','Triple EMA',4,20,'3E1−3E2+E3','三重指数移动平均，进一步降低趋势滞后。'),
 ('HMA 赫尔移动平均','Hull Moving Average',5,20,'WMA(2WMA(n/2)−WMA(n), √n)','赫尔移动平均：加权均线差值再做低阶 WMA，响应更快更平滑。'),
 ('KAMA 考夫曼自适应均线','Kaufman Adaptive MA',6,10,'ER=(|x_t−x_{t-n}|)/Σ|Δx|, SC=(ER·(f−s)+s)²','考夫曼自适应均线：按效率系数 ER 在快线 (fast) 与慢线 (slow) 间自适应平滑。'),
 ('ZLEMA 零滞后指数均线','Zero-Lag EMA',7,20,'EMA(2x_t−x_{t-lag}), lag=n/2','零滞后 EMA：用去滞后输入 2x_t−x_{t-lag} 补偿均线延迟。'),
 ('TRIMA 三角移动平均','Triangular Moving Average',8,20,'SMA(SMA(x,n),n)','三角移动平均：两次 SMA 得到三角形权重。'),
 ('RMA Wilder 平滑','Wilder Moving Average (RMA)',9,14,'αx_t+(1-α)RMA_{t-1}, α=1/n','Wilder 平滑（SMMA/RMA），α=1/window，RSI/ATR 常用基础。'),
]
for nm,en,k,w,ex,ds in ma:
    s4(nm,en,'均线值',ex,ds,{'x_col':'','window':w},k)

osc = [
 ('RSI 相对强弱指标','Relative Strength Index',10,14,'100·avgGain/(avgGain+avgLoss)','RSI：Wilder 平滑后的平均涨幅占涨跌总幅度比例（0–100）。','均线值'),
 ('Stochastic %K 随机指标','Stochastic Oscillator %K',11,14,'100·(x−low_n)/(high_n−low_n)','随机指标 %K：收盘（当前值）在窗口高低区间中的位置。','百分比'),
 ('Stochastic %D 随机指标','Stochastic Oscillator %D',12,14,'SMA(%K,3)','随机指标 %D：%K 的 3 期简单移动平均，作信号线。','百分比'),
 ('Williams %R 威廉指标','Williams %R',13,14,'−100·(high_n−x)/(high_n−low_n)','威廉 %R：当前值相对窗口高点的位置（−100–0）。','百分比'),
 ('CCI 顺势指标','Commodity Channel Index',14,20,'(x−SMA_n)/(0.015·mean|dev|)','顺势指标 CCI：偏离均值相对平均绝对偏差的标准化距离。','指标值'),
 ('MOM 动量指标','Momentum Indicator',15,10,'x_t−x_{t−n}','动量指标：当前值相对 window 期前的差分。','指标值'),
 ('ROC 变动率','Rate of Change',16,10,'100·(x_t/x_{t−n}−1)','变动率 ROC：相对 window 期前的百分比变化。','百分比'),
 ('TRIX 三重指数平滑摆动','TRIX Oscillator',17,15,'100·(E3_t/E3_{t−1}−1)','TRIX：三重 EMA 的百分比变化率，过滤短期噪音。','百分比'),
 ('Aroon 上行','Aroon Up',18,25,'100·(n−距最高点期数)/n','Aroon 上行：窗口内最新最高点距今的期数占比。','百分比'),
 ('Aroon 下行','Aroon Down',19,25,'100·(n−距最低点期数)/n','Aroon 下行：窗口内最新最低点距今的期数占比。','百分比'),
 ('Aroon 振荡器','Aroon Oscillator',20,25,'AroonUp−AroonDown','Aroon 振荡器：上行减下行，衡量趋势方向强度。','指标值'),
 ('CMO 钱德动量振荡','Chande Momentum Oscillator',21,14,'100·(Σ涨−Σ跌)/(Σ涨+Σ跌)','钱德动量振荡：窗口内上涨与下跌之和的相对差。','百分比'),
 ('BIAS 乖离率','Bias Ratio',22,20,'(x−SMA_n)/SMA_n·100%','乖离率：当前值偏离移动平均的百分比。','百分比'),
 ('MACD 快慢线','MACD Line',23,12,'EMA(12)−EMA(26)','MACD 快线：12 期 EMA 减 26 期 EMA。','指标值'),
 ('MACD 信号线','MACD Signal Line',24,9,'EMA(MACD,9)','MACD 信号线：MACD 的 9 期 EMA。','指标值'),
 ('MACD 柱状图','MACD Histogram',25,12,'MACD−Signal','MACD 柱：快慢线差减信号线。','指标值'),
 ('布林带上轨','Bollinger Upper Band',26,20,'SMA_n+2σ_n','布林带上轨：移动平均加 2 倍窗口标准差。','上轨'),
 ('布林带中轨','Bollinger Middle Band',27,20,'SMA_n','布林带中轨：窗口简单移动平均。','中轨'),
 ('布林带下轨','Bollinger Lower Band',28,20,'SMA_n−2σ_n','布林带下轨：移动平均减 2 倍窗口标准差。','下轨'),
 ('DPO 区间震荡线','Detrended Price Oscillator',29,20,'x_t−SMA_{t−lag}, lag=n/2+1','区间震荡线 DPO：价格减去后移的移动平均，去趋势周期分量。','指标值'),
 ('TSI 真实强度指数','True Strength Index',30,25,'100·EMA(EMA(Δx,m),13)/EMA(EMA(|Δx|,m),13)','真实强度指数：双平滑差分与双平滑绝对差分之比。','指标值'),
 ('SMI 随机动量指数','Stochastic Momentum Index',31,14,'100·(x−mid_n)/(0.5·(high_n−low_n))','随机动量指数：当前值相对窗口中点的位置。','指标值'),
 ('PPO 价格振荡器','Percentage Price Oscillator',32,26,'100·(EMA12−EMA26)/EMA26','价格振荡器 PPO：MACD 相对慢线的百分比形式。','百分比'),
]
for nm,en,k,w,ex,ds,outn in osc:
    s4(nm,en,outn,ex,ds,{'x_col':'','window':w},k)

filt = [
 ('一维滑动中值滤波','Sliding Median Filter (1D)',33,7,'median(x_{t−h..t+h})','中值滤波：对称窗口取中位数，去除脉冲噪点。'),
 ('Savitzky-Golay 平滑（11,2）','Savitzky-Golay Smoother (11,2)',34,11,'Σ w_j x_{t+j}（11 点 2 阶）','11 点 2 阶 Savitzky-Golay 卷积平滑，保留峰形。'),
 ('Savitzky-Golay 平滑（21,3）','Savitzky-Golay Smoother (21,3)',35,21,'Σ w_j x_{t+j}（21 点 3 阶）','21 点 3 阶 Savitzky-Golay 卷积平滑，适合宽峰平滑。'),
 ('高斯平滑滤波','Gaussian Smoothing Filter',36,11,'Σ exp(−d²/2σ²)x/Σw, σ=n/3','高斯核加权平滑，σ 由 window 推导。'),
 ('汉宁窗加权平滑','Hann-weighted Smoother',37,11,'Σ w_j x_j, w=0.5−0.5cos(2πj/(m−1))','汉宁窗加权移动平均，旁瓣抑制好。'),
 ('汉明窗加权平滑','Hamming-weighted Smoother',38,11,'Σ w_j x_j, w=0.54−0.46cos(2πj/(m−1))','汉明窗加权移动平均。'),
 ('一阶低通滤波（单极点）','First-order Low-pass Filter',39,10,'α=1/n, y_t=y_{t−1}+α(x_t−y_{t−1})','单极点低通滤波，window 控制截止（α=1/window）。'),
 ('二阶 Butterworth 低通（fc=0.1）','Second-order Butterworth Low-pass',40,10,'RBJ 双二阶低通 fc=0.1,Q=0.7071','二阶 Butterworth 低通滤波（RBJ biquad 系数）。'),
 ('形态学膨胀（最大值滤波）','Morphological Dilation',41,5,'max(x_{t−h..t+h})','一维灰度形态学膨胀（最大值滤波）。'),
 ('形态学腐蚀（最小值滤波）','Morphological Erosion',42,5,'min(x_{t−h..t+h})','一维灰度形态学腐蚀（最小值滤波）。'),
 ('形态学开运算','Morphological Opening',43,5,'dilate(erode(x))','先腐蚀后膨胀的开运算，去除正向尖峰。'),
 ('形态学闭运算','Morphological Closing',44,5,'erode(dilate(x))','先膨胀后腐蚀的闭运算，填补负向凹陷。'),
 ('双边滤波（1D）','Bilateral Filter (1D)',45,7,'Σ w_s(d) w_r(Δx) x / Σw','一维双边滤波：空间核×值域核，保边平滑。'),
 ('小波软阈值去噪（Haar）','Wavelet Soft-threshold Denoise (Haar)',46,64,'3 层 Haar DWT，σ=MAD/0.6745，thr=σ√(2lnn)','Haar 小波 3 层分解，细节系数按通用阈值软收缩后重构。'),
]
for nm,en,k,w,ex,ds in filt:
    s4(nm,en,'滤波信号',ex,ds,{'x_col':'','window':w},k)

feat = [
 ('滚动波动率（收益率）','Rolling Return Volatility',47,20,'std(Δx/x, ddof=1)','滚动窗口内收益率的样本标准差（波动率）。'),
 ('GARCH(1,1) 条件波动率','GARCH(1,1) Conditional Volatility',48,20,'σ²_t=ω+αr²_{t−1}+βσ²_{t−1}, α=0.08,β=0.90','GARCH(1,1) 条件方差（α=0.08、β=0.90，ω 由长期方差校准），输出条件波动率 σ。'),
 ('滚动样本偏度','Rolling Sample Skewness',49,30,'m3/m2^{3/2}','滚动窗口内矩偏度，刻画局部偏斜方向。'),
 ('滚动超额峰度','Rolling Excess Kurtosis',50,40,'m4/m2²−3','滚动窗口内超额峰度（正态为 0）。'),
 ('滚动 P90−P10 价差','Rolling P90-P10 Spread',51,30,'Q90−Q10','滚动窗口 90% 与 10% 分位数之差，稳健离散幅度。'),
 ('滚动效率系数（ER）','Rolling Efficiency Ratio',52,20,'|x_t−x_{t−n}|/Σ|Δx|','滚动效率系数：净变化相对路径长度，0 噪声 1 趋势。'),
 ('滚动趋势强度（R²）','Rolling Trend R²',53,20,'OLS(x~t) 的决定系数','滚动窗口线性趋势拟合的 R²。'),
 ('滚动 DFA Hurst 指数','Rolling DFA Hurst Exponent',54,48,'H=ln(F16/F8)/ln2','去趋势波动分析（DFA）估计滚动窗口 Hurst 指数（盒长 8 与 16）。'),
 ('滚动 Omega 比率','Rolling Omega Ratio',55,20,'Σ正收益/Σ|负收益|','滚动窗口涨幅总和与跌幅绝对值总和之比。'),
 ('滚动上涨样本占比','Rolling Up-period Share',56,20,'#{Δx>0}/(n−1)','滚动窗口内相邻差分上涨的比例。'),
 ('滚动偏度调整均值','Rolling Skew-adjusted Mean',57,30,'mean−skew·std','滚动均值减去偏度乘标准差，惩罚偏态风险。'),
 ('滚动 Higuchi 分形维数','Rolling Higuchi Fractal Dimension',58,48,'FD=ln(L1/L2)/ln2','滚动窗口 Higuchi 路径长度法估计分形维数（k=1,2）。'),
 ('滚动 CVaR（5% 尾部）','Rolling CVaR (5% tail)',59,30,'mean(最差 5% 收益)','滚动窗口收益率最差 5% 尾部均值（条件风险价值）。'),
]
for nm,en,k,w,ex,ds in feat:
    s4(nm,en,'指标值',ex,ds,{'x_col':'','window':w},k)

# ============================ STATS (60) ============================
def st4(name, en, outn, example, desc, defaults, kind, minin=1):
    add('stats', name, en, 'stat3', minin, outn, example, desc, defaults, 'crate::algo_ext4::stat4(s, p, %d)' % kind)

st_pt = [
 ('Box-Cox 幂变换（λ）','Box-Cox Power Transform','变换值','(x^λ−1)/λ（λ=0 时 ln x）','Box-Cox 幂变换，要求 x>0，λ 可调。',{'x_col':'','lambda':0.0},0),
 ('平移对数变换','Shifted Log Transform','变换值','ln(x+c)','平移对数变换 ln(x+c)，shift 保证正值。',{'x_col':'','shift':1.0},1),
 ('双曲余弦变换','Hyperbolic Cosine Transform','变换值','cosh(x)','双曲余弦变换（输入限幅 ±20 防溢出）。',{'x_col':''},2),
 ('双曲正割变换','Hyperbolic Secant Transform','变换值','sech(x)=1/cosh(x)','双曲正割变换，输出 (0,1]。',{'x_col':''},3),
 ('经验 Logistic 概率变换','Empirical Logistic Probability Transform','变换值','ln(F/(1−F))','由经验 CDF 中点概率 F 做 Logistic 概率纸变换。',{'x_col':''},4),
 ('经验 Gumbel 概率变换','Empirical Gumbel Probability Transform','变换值','−ln(−ln F)','经验 CDF 的 Gumbel（极值）概率纸变换。',{'x_col':''},5),
 ('经验 Laplace 概率变换','Empirical Laplace Probability Transform','变换值','ln(2F) 或 −ln(2(1−F))','经验 CDF 的拉普拉斯概率纸变换。',{'x_col':''},6),
 ('经验正态概率变换','Empirical Normal Probability Transform','变换值','Φ⁻¹(F)','经验 CDF 中点概率映射到标准正态分位。',{'x_col':''},7),
 ('秩标准化（Z 秩）','Standardized Rank','Z 秩','(rank−mean)/std','将平均秩序列标准化为均值 0、标准差 1。',{'x_col':''},8),
 ('百分位秩（0–1）','Percentile Rank (0-1)','百分位秩','(rank−0.5)/n','平均秩换算为 0–1 中点百分位。',{'x_col':''},9),
 ('Huber 压缩','Huber Compression','压缩值','sign(x)·min(|x|,δ)','Huber 限幅压缩，delta 为阈值。',{'x_col':'','delta':1.0},10),
 ('软阈值收缩','Soft Thresholding','收缩值','sign(x)·max(|x|−λ,0)','软阈值算子（近端算子），λ 为阈值。',{'x_col':'','lambda':0.5},11),
 ('硬阈值保留','Hard Thresholding','阈值值','|x|<λ ? 0 : x','硬阈值：抑制小幅值成分。',{'x_col':'','lambda':0.5},12),
 ('反正切压缩','Arctangent Compression','压缩值','atan(x/s)','反正切饱和压缩，scale 控制线性区宽度。',{'x_col':'','scale':1.0},13),
 ('经验均匀化变换','Empirical Uniformization','变换值','F_mid(x)','经验 CDF 中点概率映射，输出均匀 (0,1) 值。',{'x_col':''},14),
 ('幂压缩（保号）','Signed Power Compression','压缩值','sign(x)·|x|^γ','保号幂压缩，gamma 控制压缩强度。',{'x_col':'','gamma':0.5},15),
 ('Tukey 幂阶梯变换','Tukey Ladder Transform','变换值','x^γ（x≥0），−|x|^γ（x<0）','Tukey 幂阶梯：正负分别按幂 γ 变换。',{'x_col':'','gamma':0.5},16),
 ('非对称缩尾','Asymmetric Winsorization','缩尾值','clip(x, P_lo, P_hi)','按 lo/hi 百分位上下限缩尾截断。',{'x_col':'','lo':5,'hi':95},17),
]
for nm,en,outn,ex,ds,df,k in st_pt:
    st4(nm,en,outn,ex,ds,df,k)

st_win = [
 ('滚动几何标准差','Rolling Geometric Std Dev','滚动几何标准差','exp(std(ln x))','窗口内对数标准差取指数，衡量乘性波动。',{'x_col':'','window':20},18),
 ('滚动下偏矩','Rolling Downside Partial Moment','下偏矩','√mean(min(x,0)²)','窗口内负半轴平方均值平方根（下行风险）。',{'x_col':'','window':20},19),
 ('滚动上偏矩','Rolling Upside Partial Moment','上偏矩','√mean(max(x,0)²)','窗口内正半轴平方均值平方根（上行潜力）。',{'x_col':'','window':20},20),
 ('滚动 Sortino 比率','Rolling Sortino Ratio','Sortino','mean/下偏矩','窗口均值与下行偏差之比。',{'x_col':'','window':20},21),
 ('滚动 Calmar 比率','Rolling Calmar Ratio','Calmar','mean/max drawdown','窗口均值与最大回撤幅度之比。',{'x_col':'','window':30},22),
 ('滚动崩溃概率','Rolling Crash Probability','崩溃概率','P(x<mean−2σ)','窗口内低于均值 2 个标准差的样本占比。',{'x_col':'','window':30},23),
 ('滚动 AR(1) 一步残差','Rolling AR(1) Residual','残差','x_t−(a+b·x_{t−1})','窗口内 AR(1) 线性拟合对最后一点的一步预测残差。',{'x_col':'','window':30},24),
 ('滚动平稳性（残差比）','Rolling Stationarity Ratio','残差比','σ(残差)/σ(x)','线性去趋势残差标准差与原序列标准差之比，越小越平稳。',{'x_col':'','window':30},25),
 ('滚动趋势 t 统计量','Rolling Trend t-statistic','t 值','slope/SE(slope)','窗口线性趋势斜率的 t 统计量，衡量趋势显著性。',{'x_col':'','window':30},26),
 ('滚动离群计数','Rolling Outlier Count','离群数','#{|z|>2}','窗口内 |Z 分数|>2 的样本个数。',{'x_col':'','window':30},27),
 ('滚动 Hill 尾指数','Rolling Hill Tail Index','尾指数','Hill 估计量（上尾 20%）','窗口内上尾 Hill 估计量，度量厚尾程度。',{'x_col':'','window':40},28),
 ('滚动相关系数','Rolling Correlation','相关系数','corr(x,y) over window','滚动窗口内 x 与第二输入列 y 的 Pearson 相关。',{'x_col':'','y_col':'','window':30},29,2),
 ('滚动 Beta','Rolling Beta','Beta','cov(x,y)/var(y)','滚动窗口内 x 对 y 的回归斜率（Beta）。',{'x_col':'','y_col':'','window':30},30,2),
 ('滚动 Spearman 秩相关','Rolling Spearman Correlation','秩相关','corr(rank(x),rank(y))','滚动窗口内秩相关。',{'x_col':'','y_col':'','window':30},31,2),
 ('滚动配对残差','Rolling Pair Residual','残差','x−(a+b·y)','滚动窗口内 x 对 y 回归的当前点残差。',{'x_col':'','y_col':'','window':30},32,2),
 ('滚动上行捕获率','Rolling Upside Capture','捕获率','ΣΔx(涨)/ΣΔy(涨)','y 上涨窗口中 x 涨幅与 y 涨幅之比。',{'x_col':'','y_col':'','window':30},33,2),
 ('滚动下行捕获率','Rolling Downside Capture','捕获率','ΣΔx(跌)/Σ|Δy(跌)|','y 下跌窗口中 x 跌幅与 y 跌幅之比。',{'x_col':'','y_col':'','window':30},34,2),
 ('滚动配对价差','Rolling Pair Spread','价差','x−a−b·y','滚动窗口 OLS 配对价差（当前点）。',{'x_col':'','y_col':'','window':30},35,2),
 ('滚动价差 Z 分数','Rolling Spread Z-score','Z 分数','(spread−mean)/std','配对价差在滚动窗口内的 Z 分数。',{'x_col':'','y_col':'','window':30},36,2),
 ('滚动协方差条件数','Rolling Covariance Condition Number','条件数','λmax/λmin（2×2）','(x,y) 滚动协方差矩阵特征值之比，度量共线性。',{'x_col':'','y_col':'','window':30},37,2),
]
for t in st_win:
    nm,en,outn,ex,ds,df,k = t[:7]
    mi = t[7] if len(t) > 7 else 1
    st4(nm,en,outn,ex,ds,df,k,mi)

st_seq = [
 ('中心差分','Central Difference','差分值','(x_{t+1}−x_{t−1})/2','中心一阶差分。',{'x_col':''},38),
 ('二阶中心差分','Second Central Difference','差分值','x_{t+1}−2x_t+x_{t−1}','中心二阶差分。',{'x_col':''},39),
 ('季节差分','Seasonal Difference','差分值','x_t−x_{t−s}','按周期 s 的季节差分（前 s 项为 0）。',{'x_col':'','period':4},40),
 ('前向填充（LOCF）','Last Observation Carried Forward','填充值','x_t^f=最后有限值','缺失值（NaN）沿用上一有效值。',{'x_col':''},41),
 ('局部极大值标记','Local Maximum Marker','标记','1{x_t>max(x_{t−1},x_{t+1})}','局部极大点标记 1，其余 0。',{'x_col':''},42),
 ('局部极小值标记','Local Minimum Marker','标记','1{x_t<min(x_{t−1},x_{t+1})}','局部极小点标记 1，其余 0。',{'x_col':''},43),
 ('累积梯形积分','Cumulative Trapezoid Integral','积分值','Σ (x_j+x_{j−1})/2','梯形法累积积分（步长 1）。',{'x_col':''},44),
 ('折扣累积和','Discounted Cumulative Sum','折扣和','S_t=x_t+d·S_{t−1}','指数折扣累积和，decay 为折扣因子。',{'x_col':'','decay':0.9},45),
 ('扩展窗口 Z 分数','Expanding Z-score','Z 分数','(x_t−mean_{1..t})/std_{1..t}','扩展窗口（从头到当前）标准分数。',{'x_col':''},46),
 ('扩展窗口百分位','Expanding Percentile Rank','百分位','(#{≤x_t}−0.5·#{=x_t})/t','当前值在扩展窗口内的百分位。',{'x_col':''},47),
 ('布林带 %B','Bollinger %B','%B','(x−lower)/(upper−lower)','布林带 %B：当前值在上下轨之间的相对位置。',{'x_col':'','window':20},48),
 ('布林带带宽','Bollinger Bandwidth','带宽','4σ/SMA','布林带宽度 (上轨−下轨)/中轨。',{'x_col':'','window':20},49),
 ('标准化差分','Standardized Difference','差分 Z','Δx_t/std_w(Δx)','一阶差分除以滚动差分标准差。',{'x_col':'','window':20},50),
 ('指数加权平均绝对偏差','EWMA Mean Absolute Deviation','偏差','EMA(|x−SMA|)','绝对偏离的指数加权均值。',{'x_col':'','window':14},51),
]
for nm,en,outn,ex,ds,df,k in st_seq:
    st4(nm,en,outn,ex,ds,df,k)

st_misc = [
 ('高斯核密度估计值','Gaussian KDE Value','密度值','(1/nh)Σφ((x−x_i)/h)','在每个样本点处的高斯核密度估计（Silverman 带宽×bw）。',{'x_col':'','bw':1.0},52),
 ('正态 QQ 理论分位','Normal QQ Theoretical Quantiles','理论分位','mean+sd·Φ⁻¹(F)','按经验 CDF 中点生成同均值标准差的正态理论分位序列。',{'x_col':''},53),
 ('稳健离群分数','Robust Outlier Score','离群分数','(x−med)/(1.4826·MAD)','中位数与 MAD 的稳健标准化离群分数。',{'x_col':''},54),
 ('经验贝叶斯收缩','Empirical Bayes Shrinkage','收缩值','(x+k·med)/(k+1)','向中位数收缩的经验贝叶斯估计，k 为收缩强度。',{'x_col':'','k':3},55),
 ('Hampel 滤波','Hampel Filter','滤波值','超 med±3·1.4826MAD 者替换为 med','Hampel 滤波：剔除并替换超过 3 倍稳健标准差的离群点。',{'x_col':''},56),
 ('Huber 位置 M 估计','Huber Location M-estimate','位置估计','加权迭代均值（Huber 权）','Huber M 估计的稳健位置，输出为每样本复用同一位置值。',{'x_col':''},57),
 ('Tukey 双权位置估计','Tukey Biweight Location','位置估计','双权迭代重加权均值','Tukey 双权稳健位置估计，输出为每样本复用的位置值。',{'x_col':''},58),
 ('对数正态标准化','Lognormal Standardization','标准化值','(ln x−mean)/std','对正数取对数后的 Z 分数（对数正态标准化）。',{'x_col':''},59),
]
for nm,en,outn,ex,ds,df,k in st_misc:
    st4(nm,en,outn,ex,ds,df,k)

# ============================ FINANCE (45) ============================
def f4(name, en, outn, example, desc, ncols, kind, extra=None):
    d = {}
    keys = ['a_col', 'b_col', 'c_col', 'd_col']
    for i in range(ncols):
        d[keys[i]] = ''
    if extra:
        d.update(extra)
    add('finance', name, en, 'fin3', max(1, ncols), outn, example, desc, d, 'crate::algo_ext4::fin4(s, p, %d)' % kind)

fin = [
 ('流动比率','Current Ratio','倍','流动资产/流动负债','流动资产对流动负债的覆盖倍数。',2,0),
 ('速动比率','Quick Ratio','倍','(流动资产−存货)/流动负债','剔除存货后的短期偿债能力。',3,1),
 ('现金比率','Cash Ratio','倍','现金及等价物/流动负债','现金类资产对流动负债的覆盖。',2,2),
 ('资产负债率','Debt-to-Asset Ratio','比例','总负债/总资产','负债占全部资产的比重。',2,3),
 ('产权比率','Debt-to-Equity Ratio','倍','总负债/所有者权益','负债与股东权益之比。',2,4),
 ('权益乘数','Equity Multiplier','倍','总资产/所有者权益','杜邦分析中的财务杠杆乘数。',2,5),
 ('利息保障倍数','Interest Coverage Ratio','倍','EBIT/利息费用','息税前利润对利息支出的覆盖倍数。',2,6),
 ('毛利率','Gross Margin','比例','(营业收入−营业成本)/营业收入','毛利占营业收入的比例。',2,7),
 ('营业利润率','Operating Margin','比例','营业利润/营业收入','营业利润占收入比例。',2,8),
 ('净利率','Net Profit Margin','比例','净利润/营业收入','净利润占收入比例。',2,9),
 ('总资产收益率（ROA）','Return on Assets','比例','净利润/总资产','单位资产创造的净利润。',2,10),
 ('杜邦 ROE 分解','DuPont ROE','比例','净利率×总资产周转率×权益乘数','三因素杜邦分解的净资产收益率。',3,11),
 ('存货周转率','Inventory Turnover','次','营业成本/平均存货','存货周转速度。',2,12),
 ('应收账款周转率','Receivables Turnover','次','营业收入/平均应收账款','应收账款回收速度。',2,13),
 ('总资产周转率','Asset Turnover','次','营业收入/总资产','资产使用效率。',2,14),
 ('固定资产周转率','Fixed Asset Turnover','次','营业收入/固定资产','固定资产使用效率。',2,15),
 ('现金转换周期','Cash Conversion Cycle','天','存货天数+应收天数−应付天数','从付现到收现的净营运周期（天）。',3,16),
 ('营运资本','Working Capital','金额','流动资产−流动负债','短期营运资金净额。',2,17),
 ('自由现金流','Free Cash Flow','金额','经营现金流−资本支出','可自由支配的现金流。',2,18),
 ('企业价值（EV）','Enterprise Value','金额','市值+总负债−现金','企业整体价值。',3,19),
 ('EV/EBITDA 倍数','EV/EBITDA Multiple','倍','EV/EBITDA','企业价值与息税折旧摊销前利润之比。',2,20),
 ('EV/销售额倍数','EV/Sales Multiple','倍','EV/营业收入','企业价值与销售收入之比。',2,21),
 ('市现率（P/CF）','Price-to-Cash-Flow Ratio','倍','市值/经营现金流','市值与经营现金流之比。',2,22),
 ('EV/NOPAT 倍数','EV/NOPAT Multiple','倍','EV/NOPAT','企业价值与税后经营利润之比。',2,23),
 ('股息覆盖倍数','Dividend Coverage Ratio','倍','净利润/现金股利','净利润对股利的覆盖能力。',2,24),
 ('留存收益率','Retention Ratio','比例','1−股利/净利润','留存于企业内部的利润比例。',2,25),
 ('内生增长率','Internal Growth Rate','比例','ROE×留存收益率','不依赖外部融资的可持续增长近似。',2,26),
 ('平均净资产收益率','Average ROE','比例','净利润/((期初权益+期末权益)/2)','以期初期末平均权益计算的 ROE。',3,27),
 ('每股收益（EPS）','Earnings Per Share','元/股','净利润/总股本','每股净利润。',2,28),
 ('每股净资产（BVPS）','Book Value Per Share','元/股','所有者权益/总股本','每股账面净资产。',2,29),
 ('每股经营现金流','Operating Cash Flow Per Share','元/股','经营现金流/总股本','每股经营现金流。',2,30),
 ('现金股利保障倍数','Cash Dividend Coverage','倍','经营现金流/现金股利','经营现金流对股利支付的覆盖。',2,31),
 ('名义年利率（由 EAR 反推）','Nominal Rate from EAR','比例','m·[(1+EAR)^{1/m}−1]','由有效年利率反推每年复利 m 次的名义利率。',2,32),
 ('翻倍期数（精确）','Doubling Period (Exact)','期','ln2/ln(1+r)','资金按固定利率翻倍所需期数（精确式）。',1,33),
 ('年金现值因子','Annuity Present Value Factor','因子','(1−(1+r)^{−n})/r','每期 1 元年金的现值系数。',2,34),
 ('资本回收系数（CRF）','Capital Recovery Factor','因子','r(1+r)^n/((1+r)^n−1)','初始投资换算为等额年金的系数。',2,35),
 ('偿债覆盖率（DSCR）','Debt Service Coverage Ratio','倍','经营现金流/应还本息','经营现金流对债务本息的覆盖。',2,36),
 ('贷款价值比（LTV）','Loan-to-Value Ratio','比例','贷款额/估值','贷款余额相对抵押物估值的比例。',2,37),
 ('EBITDA 利息覆盖率','EBITDA Interest Coverage','倍','EBITDA/利息费用','EBITDA 对利息的覆盖倍数。',2,38),
 ('营业周期','Operating Cycle','天','存货天数+应收天数','存货与应收合计的经营周期（天）。',2,39),
 ('应付账款周转天数','Days Payable Outstanding','天','应付账款/营业成本×365','平均付款天数。',2,40),
 ('现金流收入比','Cash Flow-to-Revenue Ratio','比例','经营现金流/营业收入','经营现金流占收入比重。',2,41),
 ('剩余收益（RI）','Residual Income','金额','净利润−权益×要求回报率','超过权益资本成本部分的剩余收益。',3,42),
 ('托宾 Q','Tobin Q','倍','市值/资产重置成本','市值与企业资产重置成本之比。',2,43),
 ('营业现金比率','Operating Cash Ratio','比例','经营现金流/营业收入','经营现金流入对收入的转化率。',2,44),
]
# rename one duplicate formula label check: indices 0..44 cover all; ensure every kind 0..44 present
for nm,en,outn,ex,ds,nc,k in fin:
    f4(nm,en,outn,ex,ds,nc,k)

# ============================ OPT (25) ============================
def o4(name, en, outn, example, desc, ncols, kind):
    keys = ['a_col', 'b_col', 'c_col', 'd_col']
    d = {keys[i]: '' for i in range(ncols)}
    add('opt', name, en, 'opt3', ncols, outn, example, desc, d, 'crate::algo_ext4::opt4(s, p, %d)' % kind)

opt = [
 ('Booth 函数','Booth Function','函数值','(x+2y−7)²+(2x+y−5)²','Booth 二维凸优化基准（最优 x=1,y=3）。',2,0),
 ('Beale 函数','Beale Function','函数值','(1.5−x+xy)²+(2.25−x+xy²)²+(2.625−x+xy³)²','Beale 非凸基准函数。',2,1),
 ('Branin 函数','Branin Function','函数值','(y−5.1x²/4π²+5x/π−6)²+10(1−1/8π)cos x+10','Branin-Hoo 多极小基准函数。',2,2),
 ('Goldstein-Price 函数','Goldstein-Price Function','函数值','两因子乘积形式（多局部极小）','Goldstein-Price 二维高动态范围基准函数。',2,3),
 ('六峰骆驼函数','Six-hump Camel Function','函数值','(4−2.1x²+x⁴/3)x²+xy+(−4+4y²)y²','六峰骆驼多峰基准函数。',2,4),
 ('三峰骆驼函数','Three-hump Camel Function','函数值','2x²−1.05x⁴+x⁶/6+xy+y²','三峰骆驼基准函数。',2,5),
 ('McCormick 函数','McCormick Function','函数值','sin(x+y)+(x−y)²−1.5x+2.5y+1','McCormick 基准函数。',2,6),
 ('Schaffer N.2 函数','Schaffer N.2 Function','函数值','0.5+(sin²(x²−y²)−0.5)/(1+0.001(x²+y²))²','Schaffer N.2 振荡基准函数。',2,7),
 ('Schaffer N.4 函数','Schaffer N.4 Function','函数值','0.5+(cos²(sin|x²−y²|)−0.5)/(1+0.001(x²+y²))²','Schaffer N.4 振荡基准函数。',2,8),
 ('Eggholder 函数','Eggholder Function','函数值','−(y+47)sin√|x/2+y+47|−x sin√|x−(y+47)|','Eggholder 强多峰基准函数（输入限幅 ±100）。',2,9),
 ('Holder Table 函数','Holder Table Function','函数值','−|sin x cos y exp(|1−√(x²+y²)/π|)|','Holder Table 四峰基准函数。',2,10),
 ('Cross-in-Tray 函数','Cross-in-Tray Function','函数值','−0.0001(|sin x sin y exp(|100−√(x²+y²)/π|)|+1)^0.1','Cross-in-Tray 多极小基准函数。',2,11),
 ('Drop-Wave 函数','Drop-Wave Function','函数值','−(1+cos(2x)+cos(2y))exp(−(x−y)²/10)','Drop-Wave 基准函数（输入限幅 ±5）。',2,12),
 ('Bukin N.6 函数','Bukin N.6 Function','函数值','100√|y−0.01x²|+0.01|x+10|','Bukin 函数（x∈[−15,−5], y∈[−3,3]）。',2,13),
 ('Dixon-Price 函数','Dixon-Price Function','函数值','(x−1)²+2(2y²−x)²','Dixon-Price 二维基准函数。',2,14),
 ('Colville 函数','Colville Function','函数值','100(x₁²−x₂)²+(x₁−1)²+(x₃−1)²+90(x₃²−x₄)²+…','Colville 四变量基准函数（前 4 个输入为 x₁..x₄）。',4,15),
 ('Trid 函数（d=4）','Trid Function (d=4)','函数值','Σx_i²−Σx_i x_{i−1}−Σ(4−i)x_i+4·5·3/6','Trid 四元基准函数。',4,16),
 ('平方和函数','Sum Squares Function','函数值','x²+2y²','加权平方和基准函数。',2,17),
 ('球面函数','Sphere Function','函数值','x²+y²','球面基准函数（最优 0）。',2,18),
 ('旋转超椭球函数','Rotated Hyper-Ellipsoid Function','函数值','x²+2y²+3z²','旋转超椭球基准函数。',3,19),
 ('Levy N.13 函数','Levy N.13 Function','函数值','sin²(3πx)+(x−1)²(1+sin²3πy)+(y−1)²(1+sin²2πy)','Levy N.13 二维基准函数。',2,20),
 ('Alpine N.1 函数','Alpine N.1 Function','函数值','|x sin x+0.1x|+|y sin y+0.1y|','Alpine N.1 基准函数。',2,21),
 ('Damavandi 函数','Damavandi Function','函数值','(1−|sin π(x−2)sin π(y−2)/π²|)^5(2+(x−7)²+2(y−7)²)','Damavandi 多峰基准函数。',2,22),
 ('Keane 撞击函数','Keane Bump Function','函数值','sin²(x−y)sin²(x+y)/√(x²+y²)','Keane 撞击函数（原点附近尖峰）。',2,23),
 ('Bird 函数','Bird Function','函数值','sin x·e^{(1−cos y)²}+cos y·e^{(1−sin x)²}+(x−y)²','Bird 二维基准函数（输入限幅 ±6）。',2,24),
]
for nm,en,outn,ex,ds,nc,k in opt:
    o4(nm,en,outn,ex,ds,nc,k)

# ============================ ML (70) ============================
def m4(name, en, outn, example, desc, defaults, kind, minin=1):
    add('ml', name, en, 'ml3', minin, outn, example, desc, defaults, 'crate::algo_ext4::ml4(s, p, %d)' % kind)

ml_list = [
 ('线性趋势拟合','Linear Trend Fit','拟合值','OLS(x ~ t)','对样本序号做一元线性回归的拟合值（去趋势/趋势提取）。',{'x_col':''},0,1),
 ('二次多项式趋势拟合','Quadratic Polynomial Fit','拟合值','OLS(x ~ t + t²)','二次多项式趋势拟合。',{'x_col':''},1,1),
 ('三次多项式趋势拟合','Cubic Polynomial Fit','拟合值','OLS(x ~ t + t² + t³)','三次多项式趋势拟合。',{'x_col':''},2,1),
 ('指数趋势拟合','Exponential Trend Fit','拟合值','exp(OLS(ln x ~ t))','指数趋势拟合（x>0），否则回退线性。',{'x_col':''},3,1),
 ('对数趋势拟合','Logarithmic Trend Fit','拟合值','OLS(x ~ ln t)','对数趋势拟合。',{'x_col':''},4,1),
 ('幂律趋势拟合','Power-law Trend Fit','拟合值','exp(OLS(ln x ~ ln t))','幂律趋势拟合（x>0），否则回退线性。',{'x_col':''},5,1),
 ('四次多项式趋势拟合','Quartic Polynomial Fit','拟合值','OLS(x ~ t..t⁴)','四次多项式趋势拟合。',{'x_col':''},6,1),
 ('移动平均去趋势','Moving-average Detrending','去趋势值','x−SMA_w(x)','减去窗口移动平均后的去趋势序列。',{'x_col':'','window':15},7,1),
 ('分数阶差分（d=0.25）','Fractional Difference (d=0.25)','差分值','Σ w_k x_{t−k}, w_k=∏(d−j+1)/j','分数阶差分（d=0.25），保留长记忆同时平稳化。',{'x_col':''},8,1),
 ('分数阶差分（d=0.4）','Fractional Difference (d=0.4)','差分值','Σ w_k x_{t−k}, w_k=∏(d−j+1)/j','分数阶差分（d=0.4）。',{'x_col':''},9,1),
 ('三次 Hermite 样条平滑','Cubic Hermite Spline Smoothing','平滑值','Catmull-Rom 型三次插值','以相邻点差分斜率构造三次 Hermite 样条，对序列做平滑插值。',{'x_col':''},10,1),
 ('分段线性回归（4 段）','Piecewise Linear Regression (4 segments)','拟合值','4 段等长 OLS 线性拟合','将序列分成 4 段分别做线性拟合后拼接。',{'x_col':''},11,1),
 ('傅里叶趋势拟合（2 阶）','Fourier Trend Fit (order 2)','拟合值','a0+Σ(a_k cos+b_k sin)','2 阶傅里叶基函数最小二乘拟合的趋势分量。',{'x_col':''},12,1),
 ('岭多项式趋势（5 阶）','Ridge Polynomial Trend (degree 5)','拟合值','岭回归（5 次多项式，α=1）','5 次多项式加 L2 正则的趋势拟合。',{'x_col':''},13,1),
 ('LOESS 局部线性拟合','LOESS Local Linear Fit','拟合值','三次权局部线性回归（span）','局部加权线性回归拟合（span 为窗口占比）。',{'x_col':'','span':0.3},14,1),
 ('分位数均匀化变换','Quantile Uniformization','变换值','F_mid(x)','经验 CDF 中点映射到 (0,1)。',{'x_col':''},15,1),
 ('分位数正态化变换','Quantile Normalization','变换值','Φ⁻¹(F_mid(x))','经验 CDF 映射到标准正态分位。',{'x_col':''},16,1),
 ('最小-最大归一化','Min-Max Normalization','归一化值','(x−min)/(max−min)','线性映射到 [0,1]。',{'x_col':''},17,1),
 ('L1 归一化','L1 Normalization','归一化值','x/Σ|x|','按绝对值总和归一化。',{'x_col':''},18,1),
 ('聚类倾向（最近邻比）','Clustering Tendency (NN Ratio)','倾向比','d_nn/mean pairwise distance','最近邻距离与平均两两距离之比，越小越成簇。',{'x_col':''},19,1),
 ('局部密度（逆 kNN 距离）','Local Density (Inverse kNN Distance)','密度','1/(kNN 平均距离)','k 近邻平均距离的倒数，作为局部密度。',{'x_col':'','k':5},20,1),
 ('kNN 平均距离','kNN Mean Distance','平均距离','mean(到 k 个最近邻的距离)','每个样本到 k 个最近邻的平均距离。',{'x_col':'','k':5},21,1),
 ('直方图密度估计','Histogram Density Estimate','密度','count_b/(n·bin_width)','等宽分箱的样本密度。',{'x_col':'','bins':10},22,1),
 ('秩直方图均衡化','Rank Histogram Equalization','映射值','255·F_mid(x)','按经验 CDF 线性映射到 0–255 的均衡化。',{'x_col':''},23,1),
 ('van der Waerden 正态得分','van der Waerden Scores','得分','Φ⁻¹(rank/(n+1))','按秩生成 van der Waerden 正态得分。',{'x_col':''},24,1),
 ('Legendre P2 多项式特征','Legendre P2 Feature','特征','(3z²−1)/2，z 为 Z 分数','标准化后的二阶 Legendre 多项式特征。',{'x_col':''},25,1),
 ('饱和指数特征岭回归','Saturating-exponential Feature Ridge','预测值','岭回归（1, x, 1−e^{−|x|}）','用 [1, x, 1−e^{−|x|}] 饱和指数特征岭回归预测 y。',{'x_col':'','y_col':'','alpha':0.01},26,2),
 ('三角特征岭回归','Trigonometric Feature Ridge','预测值','岭回归（1, sin(x/2), cos(x/2)）','用三角特征 [1, sin(x/2), cos(x/2)] 岭回归预测 y。',{'x_col':'','y_col':'','alpha':0.01},27,2),
 ('二次多项式特征岭回归','Quadratic-feature Ridge Regression','预测值','岭回归（1, x, x²）','用二次多项式特征 [1, x, x²] 岭回归预测 y。',{'x_col':'','y_col':'','alpha':0.01},28,2),
 ('高斯核特征岭回归','Gaussian-kernel Feature Ridge','预测值','岭回归（1, e^{−x²/2}, x）','用高斯核特征 [1, e^{−x²/2}, x] 岭回归预测 y。',{'x_col':'','y_col':'','alpha':0.01},29,2),
 ('欧氏范数（2 维）','Euclidean Norm (2D)','距离','√(x²+y²)','二维欧氏距离（到原点）。',{'x_col':'','y_col':''},30,2),
 ('曼哈顿距离（2 维）','Manhattan Distance (2D)','距离','|x|+|y|','二维 L1 距离。',{'x_col':'','y_col':''},31,2),
 ('切比雪夫距离（2 维）','Chebyshev Distance (2D)','距离','max(|x|,|y|)','二维 L∞ 距离。',{'x_col':'','y_col':''},32,2),
 ('比值特征','Ratio Feature','比值','x/(x+y)','两变量归一化占比。',{'x_col':'','y_col':''},33,2),
 ('对数和特征','Log-sum Feature','特征','ln(1+|x|+|y|)','两变量绝对和的平滑对数。',{'x_col':'','y_col':''},34,2),
 ('Sigmoid 差值特征','Sigmoid Difference','特征','σ(x−y)','两变量差的 Sigmoid 压缩到 (0,1)。',{'x_col':'','y_col':''},35,2),
 ('乘积特征','Product Feature','特征','x·y','两变量乘积交互项。',{'x_col':'','y_col':''},36,2),
 ('调和平均','Harmonic Mean','特征','2xy/(x+y)','两变量调和平均。',{'x_col':'','y_col':''},37,2),
 ('几何平均（保号）','Signed Geometric Mean','特征','sign(xy)·√|xy|','两变量保号几何平均。',{'x_col':'','y_col':''},38,2),
 ('极角特征','Polar Angle','角度','atan2(y,x)','平面极坐标角度（弧度）。',{'x_col':'','y_col':''},39,2),
 ('二次曲面特征','Quadratic Surface Feature','特征','x²+y²+xy','含交互项的二次型特征。',{'x_col':'','y_col':''},40,2),
 ('一维 K-Means 距离（k=2）','1D K-Means Distance (k=2)','到质心距离','距离所属质心的欧氏距离','一维 K-Means（k=2，20 次迭代）分配后的质心距离。',{'x_col':''},41,1),
 ('一维 K-Means 距离（k=3）','1D K-Means Distance (k=3)','到质心距离','距离所属质心的欧氏距离','一维 K-Means（k=3）。',{'x_col':''},42,1),
 ('一维 K-Means 距离（k=4）','1D K-Means Distance (k=4)','到质心距离','距离所属质心的欧氏距离','一维 K-Means（k=4）。',{'x_col':''},43,1),
 ('二维 K-Means 距离（k=2）','2D K-Means Distance (k=2)','到质心距离','欧氏距离到所属质心','二维 K-Means（k=2）。',{'x_col':'','y_col':''},44,2),
 ('二维 K-Means 距离（k=3）','2D K-Means Distance (k=3)','到质心距离','欧氏距离到所属质心','二维 K-Means（k=3）。',{'x_col':'','y_col':''},45,2),
 ('二维 K-Means 距离（k=4）','2D K-Means Distance (k=4)','到质心距离','欧氏距离到所属质心','二维 K-Means（k=4）。',{'x_col':'','y_col':''},46,2),
 ('稳健离群分数（MAD）','Robust Outlier Score (MAD)','离群分数','(x−med)/(1.4826·MAD)','中位数绝对偏差标准化的离群分数。',{'x_col':''},47,1),
 ('箱线图须外距离','Boxplot Whisker-Outlier Distance','离群距离','max(Q1−1.5IQR−x, x−Q3−1.5IQR,0)/IQR','超出 1.5 倍 IQR 须线的归一化距离（否则 0）。',{'x_col':''},48,1),
 ('最近邻距离','Nearest Neighbor Distance','距离','min_{j≠i}|x_i−x_j|','一维最近邻（除自身）距离。',{'x_col':''},49,1),
 ('LOF 近似分数（1D）','LOF Score (1D Approximation)','LOF 分数','kNN 距离/邻居平均 kNN 距离','一维局部离群因子近似：样本 kNN 距离与其邻居平均 kNN 距离之比。',{'x_col':'','k':5},50,1),
 ('高斯对数似然','Gaussian Log-likelihood','对数似然','−½z²−ln(σ√2π)','一维高斯分布下单样本对数似然密度。',{'x_col':''},51,1),
 ('马氏距离（2 维）','Mahalanobis Distance (2D)','距离','√(zᵀΣ⁻¹z)','二维标准化协方差逆加权的马氏距离。',{'x_col':'','y_col':''},52,2),
 ('Hotelling T² 统计量','Hotelling T² Statistic','T²','n·zᵀS⁻¹z','二维 Hotelling T² 多元离群分数。',{'x_col':'','y_col':''},53,2),
 ('PCA 第一主成分得分','PCA First Component Score','投影得分','z·v₁','二维 PCA 第一特征向量方向投影。',{'x_col':'','y_col':''},54,2),
 ('PCA 重构误差（2 维）','PCA Reconstruction Error (2D)','重构误差','||z−proj·v₁||₂','二维数据仅保留第一主成分的重构残差范数。',{'x_col':'','y_col':''},55,2),
 ('随机投影得分（固定种子）','Random Projection Score','投影得分','0.7z_x−0.3z_y','固定随机方向 (0.7,−0.3) 的二维投影。',{'x_col':'','y_col':''},56,2),
 ('标准化平方和','Standardized Sum of Squares','特征','z_x²+z_y²','两变量 Z 分数平方和。',{'x_col':'','y_col':''},57,2),
 ('RBF 激活特征','RBF Activation Feature','特征','exp(−(z_x²+z_y²)/2)','二维标准化后的高斯径向基激活。',{'x_col':'','y_col':''},58,2),
 ('多项式核特征（2 次）','Polynomial Kernel Feature','特征','(1+z_x·z_y)²','二次多项式核函数值。',{'x_col':'','y_col':''},59,2),
 ('Sigmoid 核特征','Sigmoid Kernel Feature','特征','tanh(0.5z_x z_y+1)','Sigmoid（双曲正切）核函数值。',{'x_col':'','y_col':''},60,2),
 ('拉普拉斯核特征','Laplacian Kernel Feature','特征','exp(−|z_x−z_y|)','拉普拉斯核函数值。',{'x_col':'','y_col':''},61,2),
 ('余弦方向特征','Cosine Direction Feature','特征','z_x/√(z_x²+z_y²)','二维标准化向量的余弦方向投影。',{'x_col':'','y_col':''},62,2),
 ('LOESS 拟合残差','LOESS Residual','残差','x−LOESS(x)','局部加权线性回归拟合后的残差。',{'x_col':'','window':15},63,1),
 ('频域低通残差','Spectral Low-pass Residual','残差','x−DFT 低通重构','保留 DC 与前 1/4 频率的 DFT 低通重构残差。',{'x_col':''},64,1),
 ('一阶自协方差特征','Lag-1 Autocovariance Feature','特征','(x_t−μ)(x_{t−1}−μ)','当前与上一期相对均值的乘积。',{'x_col':''},65,1),
 ('滞后 2 期交叉特征','Lag-2 Cross Feature','特征','(x_t−μ_x)(y_{t−2}−μ_y)','x 当前与 y 滞后 2 期离均差乘积。',{'x_col':'','y_col':''},66,2),
 ('熵权综合得分','Entropy-weight Composite Score','综合得分','w₁z_x+w₂z_y（熵权）','按信息熵确定权重的两变量标准化加权综合得分。',{'x_col':'','y_col':''},67,2),
 ('CRITIC 综合得分','CRITIC Composite Score','综合得分','w_j∝σ_j·Σ(1−r_jk)','CRITIC 法（对比强度×冲突性）加权的综合得分。',{'x_col':'','y_col':''},68,2),
 ('变异系数权重综合得分','CV-weight Composite Score','综合得分','w_j∝CV_j','按变异系数占比加权的标准化综合得分。',{'x_col':'','y_col':''},69,2),
]
for nm,en,outn,ex,ds,df,k,mi in ml_list:
    m4(nm,en,outn,ex,ds,df,k,mi)

# ============================ NN (30) ============================
def n4(name, en, outn, example, desc, defaults, kind, minin=1):
    add('nn', name, en, 'nn3', minin, outn, example, desc, defaults, 'crate::algo_ext4::nn4(s, p, %d)' % kind)

nn_list = [
 ('SELU 激活','SELU Activation','激活值','λx (x>0)；λα(e^x−1) (x≤0)','缩放指数线性单元（λ=1.0507, α=1.6733）。',{'x_col':''},0,1),
 ('Mish 激活','Mish Activation','激活值','x·tanh(softplus(x))','Mish 自门控激活函数。',{'x_col':''},1,1),
 ('Hard-Swish 激活','Hard-Swish Activation','激活值','x·clip(x+3,0,6)/6','Hard-Swish 分段线性门控激活。',{'x_col':''},2,1),
 ('Hard-Sigmoid 激活','Hard-Sigmoid Activation','激活值','clip(0.2x+0.5,0,1)','Hard-Sigmoid 分段线性近似。',{'x_col':''},3,1),
 ('Bent Identity 激活','Bent Identity Activation','激活值','(√(x²+1)−1)/2','Bent Identity 非单调平滑近似恒等。',{'x_col':''},4,1),
 ('高斯激活','Gaussian Activation','激活值','exp(−x²)','高斯径向激活函数。',{'x_col':''},5,1),
 ('双曲正割激活','Sech Activation','激活值','sech(x)','双曲正割激活（输出 (0,1]）。',{'x_col':''},6,1),
 ('CSoftplus 激活','CSoftplus Activation','激活值','ln(1+e^{βx})/β','可调 β 的 Softplus：β 越大越接近 ReLU。',{'x_col':'','beta':1.0},7,1),
 ('ISRU 激活','ISRU Activation','激活值','x/√(1+αx²)','反平方根单元（α 可调）。',{'x_col':'','alpha':1.0},8,1),
 ('PReLU 激活','PReLU Activation','激活值','x>0 ? x : αx','参数化 ReLU（负半轴斜率 α）。',{'x_col':'','alpha':0.25},9,1),
 ('Thresholded ReLU 激活','Thresholded ReLU Activation','激活值','x>θ ? x : 0','带阈值 θ 的 ReLU。',{'x_col':'','threshold':1.0},10,1),
 ('Snake 激活','Snake Activation','激活值','x+sin²(ax)/a','Snake 周期激活函数（a 控制频率）。',{'x_col':'','a':1.0},11,1),
 ('正弦激活（sin）','Sine Activation','激活值','sin(x)','正弦激活函数。',{'x_col':''},12,1),
 ('ArcTan 激活','ArcTan Activation','激活值','atan(x)','反正切激活函数。',{'x_col':''},13,1),
 ('SoftExponential 激活','SoftExponential Activation','激活值','分段指数/对数族，α 控制曲率','SoftExponential：α>0 指数型、α<0 对数型、α=0 恒等。',{'x_col':'','alpha':0.25},14,1),
 ('ReLU6 激活','ReLU6 Activation','激活值','min(max(x,0),6)','ReLU6 截断激活（移动端常用）。',{'x_col':''},15,1),
 ('LogSigmoid 激活','LogSigmoid Activation','激活值','−ln(1+e^{−x})','对数 Sigmoid 激活（≤0）。',{'x_col':''},16,1),
 ('TanhShrink 激活','TanhShrink Activation','激活值','x−tanh(x)','TanhShrink：恒等减双曲正切。',{'x_col':''},17,1),
 ('SoftShrink 激活','SoftShrink Activation','激活值','sign(x)·max(|x|−λ,0)','软收缩激活（阈值 λ）。',{'x_col':'','lambda':0.5},18,1),
 ('HardTanh 激活','HardTanh Activation','激活值','clip(x,−1,1)','硬双曲正切激活。',{'x_col':''},19,1),
 ('ELiSH 激活','ELiSH Activation','激活值','x>0 ? xσ(x) : (e^x−1)σ(x)','指数线性 Sigmoid 混合激活。',{'x_col':''},20,1),
 ('Swish-β 激活','Swish-β Activation','激活值','x·σ(βx)','可调 β 的 Swish 自门控激活。',{'x_col':'','beta':1.0},21,1),
 ('精确 GELU 激活','Exact GELU Activation','激活值','0.5x(1+erf(x/√2))','精确高斯误差线性单元。',{'x_col':''},22,1),
 ('LeCun Tanh 激活','LeCun Tanh Activation','激活值','1.7159·tanh(2x/3)','LeCun 推荐的缩放 tanh 激活。',{'x_col':''},23,1),
 ('TanhExp 激活','TanhExp Activation','激活值','x·tanh(e^x)','TanhExp 激活函数（指数限幅）。',{'x_col':''},24,1),
 ('ReLU-Sigmoid 混合激活','ReLU-Sigmoid Mixed Activation','激活值','max(x, σ(x))','ReLU 与 Sigmoid 的逐点最大值混合激活。',{'x_col':''},25,1),
 ('Tanh 特征岭回归','Tanh-feature Ridge Regression','预测值','岭回归（1, tanh x, tanh 2x）','用 [1, tanh(x), tanh(2x)] 随机特征做岭回归预测 y。',{'x_col':'','y_col':'','alpha':0.01},26,2),
 ('正弦特征岭回归','Sine-feature Ridge Regression','预测值','岭回归（1, sin x, sin 2x）','用 [1, sin(x), sin(2x)] 傅里叶特征做岭回归预测 y。',{'x_col':'','y_col':'','alpha':0.01},27,2),
 ('ReLU 特征岭回归','ReLU-feature Ridge Regression','预测值','岭回归（1, x₊, (−x)₊）','用 ReLU 及其镜像特征做岭回归预测 y。',{'x_col':'','y_col':'','alpha':0.01},28,2),
 ('高斯 RBF 特征岭回归','Gaussian RBF-feature Ridge Regression','预测值','岭回归（1, e^{−x²}, e^{−(x−1)²}）','用两个高斯径向基特征做岭回归预测 y。',{'x_col':'','y_col':'','alpha':0.01},29,2),
]
for nm,en,outn,ex,ds,df,k,mi in nn_list:
    n4(nm,en,outn,ex,ds,df,k,mi)

# ============================ CLASSIC (10) ============================
def c4(name, en, outn, example, desc, defaults, kind, minin=1):
    add('classic', name, en, 'cls3', minin, outn, example, desc, defaults, 'crate::algo_ext4::cls4(s, p, %d)' % kind)

cls_list = [
 ('误差函数 erf(x)','Error Function erf','函数值','(2/√π)∫₀ˣ e^{−t²}dt','误差函数（精度 1e-15 级的有理逼近）。',{'x_col':''},0,1),
 ('互补误差函数 erfc(x)','Complementary Error Function','函数值','1−erf(x)','互补误差函数 erfc(x)。',{'x_col':''},1,1),
 ('伽马函数 Γ(x)','Gamma Function','函数值','Γ(x)=∫₀^∞ t^{x−1}e^{−t}dt','伽马函数（Lanczos 近似，x>0.5）。',{'x_col':''},2,1),
 ('对数伽马函数 lnΓ(x)','Log-Gamma Function','函数值','ln Γ(x)','对数伽马函数（stirling 校正）。',{'x_col':''},3,1),
 ('双伽马函数 ψ(x)','Digamma Function','函数值','ψ(x)=d lnΓ(x)/dx','双伽马（psi）函数：递推 + 渐近展开。',{'x_col':''},4,1),
 ('三伽马函数 ψ₁(x)','Trigamma Function','函数值','ψ₁(x)=d² lnΓ/dx²','三伽马函数：递推 + 渐近展开。',{'x_col':''},5,1),
 ('正态分位函数 Φ⁻¹(p)','Normal Quantile Function','分位值','Φ⁻¹(p)（p 限幅 0.001–0.999）','标准正态分位函数（Acklam 近似），输入概率限幅。',{'x_col':''},6,1),
 ('组合数 C(n,k)','Binomial Coefficient','组合数','n!/(k!(n−k)!)','组合数（整数四舍五入，n≤60 防溢出）。',{'x_col':'','y_col':''},7,2),
 ('欧拉函数 φ(n)','Euler Totient φ(n)','函数值','#{1≤k≤n: gcd(k,n)=1}','欧拉函数：小于等于 n 且与 n 互素的正整数个数（n≤10⁵）。',{'x_col':''},8,1),
 ('素数计数 π(n)','Prime Counting Function π(n)','个数','可数素数个数','不超过 n 的素数个数（埃氏筛，n≤2×10⁵）。',{'x_col':''},9,1),
]
for nm,en,outn,ex,ds,df,k,mi in cls_list:
    c4(nm,en,outn,ex,ds,df,k,mi)

# ---- sanity checks ----
assert len(A) == 300, len(A)
names = [a['name'] for a in A]
dup = sorted({n for n in names if names.count(n) > 1})
assert not dup, dup
groups = {}
for a in A:
    groups[a['group']] = groups.get(a['group'], 0) + 1
print('groups', groups)
assert groups == {'signal': 60, 'stats': 60, 'finance': 45, 'opt': 25, 'ml': 70, 'nn': 30, 'classic': 10}, groups

# existing names guard
meta_src = io.open('src/algo_meta.rs', encoding='utf-8').read()
existing = set(re.findall(r'AlgoDef \{ name: "([^"]+)"', meta_src))
clash = [n for n in names if n in existing]
assert not clash, clash

def esc(sv):
    return sv.replace('\\', '\\\\').replace('"', '\\"')

# ---- dispatch ----
arms = []
for a in A:
    arms.append('        %s => %s,' % (json.dumps(a['name'], ensure_ascii=False), a['arm']))
dispatch = ('// GENERATED by tools/gen_ext4.py — do not edit by hand.\n'
            'fn dispatch(name: &str, p: &Value, s: &Samples) -> AppResult<AlgoOut> {\n'
            '    match name {\n' + '\n'.join(arms) +
            '\n        _ => Err(AppError::algo(format!("未知算法：{}", name))),\n    }\n}\n')
io.open('src/algo_ext4_dispatch.rs', 'w', encoding='utf-8', newline='\n').write(dispatch)

# ---- metadata block ----
meta_lines = []
for a in A:
    dj = fmt_defaults(a['defaults'])
    meta_lines.append(
        '    AlgoDef { name: "%s", name_en: "%s", group: "%s", icon: "%s", min_inputs: %d, output_roles: &["%s"], example: "%s", desc: "%s", defaults: r#"%s"# },'
        % (esc(a['name']), esc(a['en']), a['group'], a['icon'], a['minin'], esc(a['out']), esc(a['example']), esc(a['desc']), dj))
block = '\n'.join(meta_lines)

src = meta_src
# insert before end of ALGOS array
marker = '\n];\n\nconst FLOAT_KEYS'
assert marker in src
ins_at = src.index(marker)
if '// <<EXT4_ALGOS>>' in src:
    # idempotent rerun: strip previous ext4 block
    st = src.index('    // <<EXT4_ALGOS>>')
    src = src[:st] + src[ins_at:]
    ins_at = src.index(marker)
src = src[:ins_at] + '\n    // <<EXT4_ALGOS>>\n' + block + src[ins_at:]

# counts / comments
src = src.replace('//! Metadata for the 459 built-in algorithms', '//! Metadata for the 759 built-in algorithms')
src = src.replace('pub static ALGOS: [AlgoDef; 759] = [', 'pub static ALGOS: [AlgoDef; 759] = [')
src = src.replace('pub static ALGOS: [AlgoDef; 459] = [', 'pub static ALGOS: [AlgoDef; 759] = [')
src = src.replace('Self-check: 459 entries', 'Self-check: 759 entries')
src = src.replace('if list.len() != 459 {', 'if list.len() != 759 {')
src = src.replace('assert_eq!(algo_names().len(), 459);', 'assert_eq!(algo_names().len(), 759);')
old_cnt = '''        assert_eq!(list.iter().filter(|m| m.group == "finance").count(), 70);
        assert_eq!(list.iter().filter(|m| m.group == "opt").count(), 29);
        assert_eq!(list.iter().filter(|m| m.group == "ml").count(), 118);
        assert_eq!(list.iter().filter(|m| m.group == "nn").count(), 55);
        assert_eq!(list.iter().filter(|m| m.group == "signal").count(), 76);
        assert_eq!(list.iter().filter(|m| m.group == "stats").count(), 76);
        assert_eq!(list.iter().filter(|m| m.group == "classic").count(), 20);
        assert_eq!(list.len(), 459);'''
new_cnt = '''        assert_eq!(list.iter().filter(|m| m.group == "finance").count(), 115);
        assert_eq!(list.iter().filter(|m| m.group == "opt").count(), 54);
        assert_eq!(list.iter().filter(|m| m.group == "ml").count(), 188);
        assert_eq!(list.iter().filter(|m| m.group == "nn").count(), 85);
        assert_eq!(list.iter().filter(|m| m.group == "signal").count(), 136);
        assert_eq!(list.iter().filter(|m| m.group == "stats").count(), 136);
        assert_eq!(list.iter().filter(|m| m.group == "classic").count(), 30);
        assert_eq!(list.len(), 759);'''
if old_cnt in src:
    src = src.replace(old_cnt, new_cnt)
elif new_cnt not in src:
    raise SystemExit('group count block not found')

# FLOAT_KEYS: append new float keys
m = re.search(r'const FLOAT_KEYS: \[&str; (\d+)\] = \[(.*?)\];', src, re.S)
assert m
existing_fk = re.findall(r'"([^"]+)"', m.group(2))
for key in ['span', 'theta']:
    if key not in existing_fk:
        existing_fk.append(key)
rows = []
for i in range(0, len(existing_fk), 10):
    rows.append('    ' + ', '.join('"%s"' % k for k in existing_fk[i:i + 10]) + ',')
new_fk = 'const FLOAT_KEYS: [&str; %d] = [\n%s\n];' % (len(existing_fk), '\n'.join(rows))
src = src[:m.start()] + new_fk + src[m.end():]
io.open('src/algo_meta.rs', 'w', encoding='utf-8', newline='\n').write(src)
print('written ext4: dispatch + metadata; total', len(A), 'float_keys', len(existing_fk))
