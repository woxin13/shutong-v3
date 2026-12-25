# -*- coding: utf-8 -*-
"""Generate V3.3 algo_ext3 dispatch arms + metadata entries (300 classic algorithms)."""
import io, json

A = []
def add(group, name, en, icon, minin, out, example, desc, defaults, arm):
    A.append(dict(group=group, name=name, en=en, icon=icon, minin=minin, out=out,
                  example=example, desc=desc, defaults=defaults, arm=arm))

SIG = 'signal'; STAT = 'stats'; FIN = 'finance'; OPT = 'opt'; ML = 'ml'; NN = 'nn'; CLS = 'classic'

def s(name, en, minin, out, example, desc, defaults, arm):
    add('signal', name, en, SIG, minin, out, example, desc, defaults, arm)
def st(name, en, minin, out, example, desc, defaults, arm):
    add('stats', name, en, STAT, minin, out, example, desc, defaults, arm)
def f(name, en, minin, out, example, desc, defaults, arm):
    add('finance', name, en, FIN, minin, out, example, desc, defaults, arm)
def o(name, en, minin, out, example, desc, defaults, arm):
    add('opt', name, en, OPT, minin, out, example, desc, defaults, arm)
def ml(name, en, minin, out, example, desc, defaults, arm):
    add('ml', name, en, ML, minin, out, example, desc, defaults, arm)
def nn(name, en, minin, out, example, desc, defaults, arm):
    add('nn', name, en, NN, minin, out, example, desc, defaults, arm)
def c(name, en, minin, out, example, desc, defaults, arm):
    add('classic', name, en, CLS, minin, out, example, desc, defaults, arm)

# ============================ SIGNAL (60) ============================
s('逆快速傅里叶变换（IFFT 重构）', 'Inverse FFT Reconstruction', 1, '重构信号', 'IFFT(FFT(x))', '对序列做 FFT 再做逆变换，还原时域信号（验证与频域重构基础）。', {'x_col':''}, 'sig_ifft(s, p)')
s('傅里叶高通滤波', 'Fourier High-pass Filter', 1, '滤波信号', 'IFFT(FFT(x)·1[k/N>lo])', '频域高通：置零低于 lo 归一化频率的频点后 IFFT 重构。', {'x_col':'','lo':0.1,'hi':0.5}, 'sig_fft_band(s, p)')
s('傅里叶带通滤波', 'Fourier Band-pass Filter', 1, '滤波信号', 'IFFT(FFT(x)·1[lo≤k/N≤hi])', '频域带通：仅保留 [lo, hi] 归一化频率通带内的频点。', {'x_col':'','lo':0.05,'hi':0.25}, 'sig_fft_band(s, p)')
s('倒谱分析（实倒谱）', 'Real Cepstrum', 1, '倒谱', 'IFFT(ln|FFT(x)|)', '对幅度谱取对数再做逆变换得到倒谱，用于分离乘性结构与周期回声。', {'x_col':''}, 'sig_cepstrum(s, p)')
s('自回归功率谱（AR(1)）', 'AR(1) Power Spectrum', 1, '功率谱', 'σ²/|1-φe^{-i2πf}|²', '由样本一阶自相关 φ 与方差构造 AR(1) 参数化功率谱。', {'x_col':''}, 'sig_ar1_psd(s, p)')
s('频谱质心轨迹', 'Spectral Centroid Track', 1, '频谱质心', 'Σk|X_k|/Σ|X_k|', '分帧计算频谱质心并回填到帧内样本，刻画频率重心随时间的变化。', {'x_col':'','window':64}, 'sig_frame(s, p, 0)')
s('频谱通量', 'Spectral Flux', 1, '频谱通量', 'Σmax(0,|X_t|-|X_{t-1}|)', '相邻帧幅度谱正向差分之和，衡量频谱突变强度。', {'x_col':'','window':64}, 'sig_flux(s, p)')
s('频谱滚降点', 'Spectral Rolloff', 1, '滚降频率', 'min{k: Σ_{j≤k}|X_j|² ≥ 0.85E}', '累积能量达到总量 85% 的频点位置（归一化），描述频谱亮度。', {'x_col':'','window':64}, 'sig_frame(s, p, 1)')
s('频谱平坦度', 'Spectral Flatness', 1, '平坦度', 'GM(|X|²)/AM(|X|²)', '幅度谱平方的几何均值与算术均值之比，接近 1 表示类噪声。', {'x_col':'','window':64}, 'sig_frame(s, p, 2)')
s('过零率', 'Zero-crossing Rate', 1, '过零率', '符号变化次数/(帧长-1)', '分帧统计信号相邻样本符号变化比例。', {'x_col':'','window':64}, 'sig_frame(s, p, 3)')
s('短时能量', 'Short-time Energy', 1, '短时能量', 'mean(x²) per frame', '分帧计算平均能量。', {'x_col':'','window':64}, 'sig_frame(s, p, 4)')
s('短时平均幅度', 'Short-time Average Magnitude', 1, '短时平均幅度', 'mean(|x|) per frame', '分帧计算平均绝对幅度。', {'x_col':'','window':64}, 'sig_frame(s, p, 5)')
s('信号均方根（滚动）', 'Rolling RMS', 1, '均方根', 'sqrt(mean(x²))', '滚动窗口均方根，度量局部能量水平。', {'x_col':'','window':20}, 'roll(s, p, "x_col", 0, 20, |seg| (seg.iter().map(|v| v * v).sum::<f64>() / seg.len().max(1) as f64).sqrt())')
s('峰峰值（滚动）', 'Rolling Peak-to-peak', 1, '峰峰值', 'max(x)-min(x)', '滚动窗口内最大值与最小值之差。', {'x_col':'','window':20}, 'roll(s, p, "x_col", 0, 20, |seg| seg.iter().cloned().fold(f64::NEG_INFINITY, f64::max) - seg.iter().cloned().fold(f64::INFINITY, f64::min))')
s('波峰因数（滚动）', 'Crest Factor', 1, '波峰因数', 'max|x|/RMS', '滚动窗口峰值与均方根之比。', {'x_col':'','window':20}, 'roll(s, p, "x_col", 0, 20, |seg| { let rms = (seg.iter().map(|v| v * v).sum::<f64>() / seg.len().max(1) as f64).sqrt(); let pk = seg.iter().map(|v| v.abs()).fold(0.0f64, f64::max); if rms > 1e-12 { pk / rms } else { 0.0 } })')
s('波形因子（滚动）', 'Shape Factor', 1, '波形因子', 'RMS/mean|x|', '滚动窗口均方根与平均绝对值之比。', {'x_col':'','window':20}, 'roll(s, p, "x_col", 0, 20, |seg| { let rms = (seg.iter().map(|v| v * v).sum::<f64>() / seg.len().max(1) as f64).sqrt(); let ma = seg.iter().map(|v| v.abs()).sum::<f64>() / seg.len().max(1) as f64; if ma > 1e-12 { rms / ma } else { 0.0 } })')
s('脉冲因子（滚动）', 'Impulse Factor', 1, '脉冲因子', 'max|x|/mean|x|', '滚动窗口峰值与平均绝对值之比。', {'x_col':'','window':20}, 'roll(s, p, "x_col", 0, 20, |seg| { let pk = seg.iter().map(|v| v.abs()).fold(0.0f64, f64::max); let ma = seg.iter().map(|v| v.abs()).sum::<f64>() / seg.len().max(1) as f64; if ma > 1e-12 { pk / ma } else { 0.0 } })')
s('裕度因子（滚动）', 'Margin Factor', 1, '裕度因子', 'max|x|/(mean√|x|)²', '滚动窗口峰值与平均平方根幅值平方之比。', {'x_col':'','window':20}, 'roll(s, p, "x_col", 0, 20, |seg| { let pk = seg.iter().map(|v| v.abs()).fold(0.0f64, f64::max); let ms = seg.iter().map(|v| v.abs().sqrt()).sum::<f64>() / seg.len().max(1) as f64; if ms > 1e-12 { pk / (ms * ms) } else { 0.0 } })')
s('包络一阶差分', 'Envelope Difference', 1, '包络差分', 'Δ|x_a(t)|', '希尔伯特包络的一阶差分，突出包络突变。', {'x_col':''}, 'sig_hilbert(s, p, 3)')
s('瞬时频率', 'Instantaneous Frequency', 1, '瞬时频率', 'dφ(t)/2π', '解析信号相位差分得到的瞬时频率。', {'x_col':''}, 'sig_hilbert(s, p, 2)')
s('解析信号虚部（希尔伯特变换）', 'Hilbert Transform', 1, '希尔伯特变换', 'Im[x(t)+jH{x}]', 'FFT 法 90° 相移得到解析信号的虚部 H(x)。', {'x_col':''}, 'sig_hilbert(s, p, 1)')
s('经验模态分解（第一 IMF）', 'Empirical Mode Decomposition (IMF1)', 1, '第一 IMF', 'x(t)-mean(上包络,下包络)', '经验模态分解：上下极值包络均值迭代剔除，输出最高频 IMF1。', {'x_col':''}, 'sig_emd(s, p)')
s('高斯加权移动平均', 'Gaussian-weighted Moving Average', 1, '高斯平滑值', 'Σw_j x_{t-j}, w_j∝e^{-d²/2σ²}', '滚动高斯核加权平均，σ = 窗口/4，平滑噪声。', {'x_col':'','window':11}, 'sig_gauss_smooth(s, p)')
s('维纳滤波（频域）', 'Wiener Filter', 1, '滤波信号', 'G(k)=max(0,(S-N)/S)', '频域维纳滤波：功率谱减去噪声底后按增益重构。', {'x_col':'','noise_ratio':0.05}, 'sig_wiener(s, p)')
s('谱减法去噪', 'Spectral Subtraction', 1, '去噪信号', 'max(|X|-alpha*mean|X|, 0.02|X|)', '幅度谱减去平均噪声估计（保留相位）后 IFFT 重构。', {'x_col':'','noise_ratio':0.5}, 'sig_specsub(s, p)')
s('一阶 RC 低通滤波', 'First-order RC Low-pass', 1, '滤波信号', 'y_t=y_{t-1}+α(x_t-y_{t-1})', '指数平滑形式的一阶低通滤波，α 控制截止。', {'x_col':'','alpha':0.2}, 'sig_rc(s, p, false)')
s('一阶 RC 高通滤波', 'First-order RC High-pass', 1, '滤波信号', 'y_t=α(y_{t-1}+x_t-x_{t-1})', '一阶差分型 RC 高通滤波，抑制慢变趋势。', {'x_col':'','alpha':0.2}, 'sig_rc(s, p, true)')
s('二阶 IIR 低通滤波', 'Biquad Low-pass Filter', 1, '滤波信号', 'RBJ 双二阶低通', '二阶 IIR（RBJ 双二阶）低通滤波，freq 为归一化截止频率、q 为品质因数。', {'x_col':'','freq':0.1,'q':0.7071}, 'sig_biquad(s, p, 0)')
s('二阶 IIR 高通滤波', 'Biquad High-pass Filter', 1, '滤波信号', 'RBJ 双二阶高通', '二阶 IIR 高通滤波。', {'x_col':'','freq':0.1,'q':0.7071}, 'sig_biquad(s, p, 1)')
s('二阶 IIR 带通滤波', 'Biquad Band-pass Filter', 1, '滤波信号', 'RBJ 双二阶带通', '二阶 IIR 带通滤波（中心频率 freq，品质因数 q）。', {'x_col':'','freq':0.1,'q':5.0}, 'sig_biquad(s, p, 2)')
s('二阶 IIR 陷波滤波器', 'Notch Filter', 1, '滤波信号', 'RBJ 双二阶陷波', '二阶 IIR 陷波滤波：抑制 freq 附近窄带成分。', {'x_col':'','freq':0.1,'q':5.0}, 'sig_biquad(s, p, 3)')
s('二阶 IIR 全通滤波器', 'All-pass Filter', 1, '滤波信号', 'RBJ 双二阶全通', '二阶 IIR 全通滤波：幅频平坦、仅调整相位。', {'x_col':'','freq':0.1,'q':0.7071}, 'sig_biquad(s, p, 4)')
s('卡尔曼滤波（一维随机游走）', 'Kalman Filter (1D Random Walk)', 1, '滤波估计', 'x̂+=K(z-x̂), K=P/(P+r)', '一维常值/随机游走状态空间卡尔曼滤波，q 为过程噪声、r 为观测噪声。', {'x_col':'','q':0.01,'r':0.1}, 'sig_kalman(s, p)')
s('布朗二次指数平滑', 'Brown Double Exponential Smoothing', 1, '拟合值', '2S1-S2', 'Brown 二次指数平滑：两个平滑序列组合给出拟合水平。', {'x_col':'','smooth':0.3}, 'sig_exp_smooth(s, p, 0)')
s('霍尔特线性趋势平滑', 'Holt Linear Trend', 1, '拟合值', 'level+trend', 'Holt 双参数（水平 + 趋势）一步向前拟合。', {'x_col':'','smooth':0.3,'trend_smooth':0.1}, 'sig_exp_smooth(s, p, 1)')
s('阻尼趋势指数平滑', 'Damped Trend Smoothing', 1, '拟合值', 'level+φ·trend', '带阻尼因子 φ 的 Holt 趋势平滑。', {'x_col':'','smooth':0.3,'trend_smooth':0.1,'damping':0.9}, 'sig_exp_smooth(s, p, 2)')
s('累积和（CUSUM）', 'Cumulative Sum (CUSUM)', 1, '累积和', 'C_t=Σ(x_i-μ-shift)', '去均值并扣除漂移 shift 后的累积和，用于变点检测。', {'x_col':'','shift':0.0}, 'sig_cusum(s, p)')
s('滚动四分位距', 'Rolling IQR', 1, '四分位距', 'Q3-Q1', '滚动窗口四分位距（稳健离散度）。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 0, 30)')
s('滚动中位数绝对偏差', 'Rolling MAD', 1, 'MAD', 'median(|x-median|)', '滚动窗口中位数绝对偏差。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 1, 30)')
s('滚动几何均值', 'Rolling Geometric Mean', 1, '几何均值', '(Πx)^(1/n)', '滚动窗口几何均值（仅正值参与）。', {'x_col':'','window':20}, 'sig_rolling_stat(s, p, 2, 20)')
s('滚动调和均值', 'Rolling Harmonic Mean', 1, '调和均值', 'n/Σ(1/x)', '滚动窗口调和均值（要求全为正）。', {'x_col':'','window':20}, 'sig_rolling_stat(s, p, 3, 20)')
s('滚动方差', 'Rolling Variance', 1, '方差', '样本方差(ddof=1)', '滚动窗口样本方差。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 4, 30)')
s('滚动变异系数', 'Rolling Coefficient of Variation', 1, '变异系数', 'σ/|μ|', '滚动窗口标准差与均值绝对值之比。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 5, 30)')
s('滚动平均绝对偏差', 'Rolling Mean Absolute Deviation', 1, '平均绝对偏差', 'mean(|x-μ|)', '滚动窗口平均绝对偏差。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 6, 30)')
s('滚动下行偏差', 'Rolling Downside Deviation', 1, '下行偏差', 'sqrt(mean(min(x,0)²))', '滚动窗口下行（低于 0）半方差平方根。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 7, 30)')
s('滚动上偏标准差', 'Rolling Upside Deviation', 1, '上偏标准差', 'sqrt(mean(max(x,0)²))', '滚动窗口上行（高于 0）半方差平方根。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 8, 30)')
s('滚动自相关（滞后 1）', 'Rolling Lag-1 Autocorrelation', 1, '自相关', 'corr(x_t, x_{t-1})', '滚动窗口内滞后 1 期自相关系数。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 9, 30)')
s('滚动 Hurst 指数（R/S）', 'Rolling Hurst Exponent (R/S)', 1, 'Hurst 指数', 'ln(R/S)/ln(n)', '滚动窗口重标极差法估计 Hurst 指数。', {'x_col':'','window':64}, 'sig_rolling_stat(s, p, 10, 64)')
s('滚动线性回归截距', 'Rolling OLS Intercept', 1, '截距', 'OLS(x_t ~ t) 截距', '滚动窗口对时间做一元线性回归的截距。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 11, 30)')
s('滚动线性回归 R²', 'Rolling OLS R²', 1, 'R²', '趋势拟合决定系数', '滚动窗口线性趋势拟合的 R²。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 12, 30)')
s('滚动最大回撤', 'Rolling Maximum Drawdown', 1, '最大回撤', 'max(peak-x)/peak', '滚动窗口内相对历史峰值的最大回撤幅度。', {'x_col':'','window':40}, 'sig_rolling_stat(s, p, 13, 40)')
s('滚动夏普比率', 'Rolling Sharpe Ratio', 1, '滚动夏普', 'μ/σ', '滚动窗口均值与标准差之比。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 14, 30)')
s('滚动 Theil–Sen 斜率', 'Rolling Theil-Sen Slope', 1, '中位斜率', 'median((x_j-x_i)/(j-i))', '滚动窗口两两斜率中位数（稳健趋势）。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 15, 30)')
s('滚动符号变化率', 'Rolling Sign Change Rate', 1, '符号变化率', '符号翻转次数/非零差分次数', '滚动窗口一阶差分符号翻转比例。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 16, 30)')
s('滚动 AR(1) 系数', 'Rolling AR(1) Coefficient', 1, 'AR(1) 系数', 'cov(x_t,x_{t-1})/var(x_{t-1})', '滚动窗口一阶自回归斜率。', {'x_col':'','window':30}, 'sig_rolling_stat(s, p, 17, 30)')
s('滚动平均绝对差分', 'Rolling Mean Absolute Difference', 1, '平均绝对差分', 'mean(|Δx|)', '滚动窗口相邻差分绝对值均值。', {'x_col':'','window':20}, 'sig_rolling_stat(s, p, 18, 20)')
s('滚动 CUSUM 极差', 'Rolling CUSUM Range', 1, 'CUSUM 极差', 'max(C)-min(C)', '滚动窗口去均值累积和的极差（稳定性指标）。', {'x_col':'','window':40}, 'sig_rolling_stat(s, p, 19, 40)')
s('滚动样本熵', 'Rolling Sample Entropy', 1, '样本熵', '-ln(A/B), m=2', '滚动窗口样本熵（m=2，r=0.2σ），度量复杂度。', {'x_col':'','window':40}, 'sig_rolling_stat(s, p, 20, 40)')
s('滚动排列熵', 'Rolling Permutation Entropy', 1, '排列熵', 'H(π)/ln(6), m=3', '滚动窗口长度 3 的序数模式香农熵（归一化）。', {'x_col':'','window':40}, 'sig_rolling_stat(s, p, 21, 40)')
s('滚动峰均比（PAPR）', 'Rolling Peak-to-average Ratio', 1, '峰均比 dB', '10log10(max x²/mean x²)', '滚动窗口峰均功率比（分贝）。', {'x_col':'','window':20}, 'sig_rolling_stat(s, p, 22, 20)')

# ============================ STATS (60) ============================
pt = [
 ('平方变换','Square Transform',0,'x²','逐样本平方变换。',{'x_col':''}),
 ('立方变换','Cube Transform',1,'x³','逐样本立方变换。',{'x_col':''}),
 ('平方根变换','Square Root Transform',2,'√x (x≥0)','非负样本的平方根变换，负值输出不适用。',{'x_col':''}),
 ('立方根变换','Cube Root Transform',3,'x^(1/3)','保留符号的立方根变换。',{'x_col':''}),
 ('倒数变换','Reciprocal Transform',4,'1/x','倒数变换，0 处不适用。',{'x_col':''}),
 ('逻辑斯蒂变换','Logistic Transform',5,'1/(1+e^{-x})','Sigmoid 压缩到 (0,1)。',{'x_col':''}),
 ('双曲正切变换','Tanh Transform',6,'tanh(x)','压缩到 (-1,1)。',{'x_col':''}),
 ('Softplus 变换','Softplus Transform',7,'ln(1+e^x)','ReLU 的光滑近似。',{'x_col':''}),
 ('ReLU 变换','ReLU Transform',8,'max(0,x)','负值截断为零。',{'x_col':''}),
 ('绝对值变换','Absolute Value Transform',9,'|x|','取绝对值。',{'x_col':''}),
 ('符号变换','Sign Transform',10,'sign(x)','输出 -1 / 0 / 1。',{'x_col':''}),
 ('指数变换','Exponential Transform',11,'e^x','指数变换（输入限幅至 700 以避免溢出）。',{'x_col':''}),
 ('反双曲正弦变换','Inverse Hyperbolic Sine',12,'asinh(x)','保留符号的对数型压缩。',{'x_col':''}),
 ('双曲正弦变换','Hyperbolic Sine Transform',13,'sinh(x)','双曲正弦变换（限幅）。',{'x_col':''}),
 ('Log1p 变换','Log1p Transform',14,'ln(1+x)','对数变换，要求 x>-1。',{'x_col':''}),
 ('小数定标标准化','Decimal Scaling',15,'x/10^ceil(log10(max|x|))','按最大绝对值的小数位整体缩放。',{'x_col':''}),
 ('L2 归一化','L2 Normalization',16,'x/||x||₂','按样本向量 L2 范数缩放。',{'x_col':''}),
 ('稳健 Z 分数','Robust Z-score',17,'(x-median)/(1.4826·MAD)','中位数与 MAD 构造的稳健标准化。',{'x_col':''}),
 ('均值中心化','Mean Centering',18,'x-mean(x)','减去样本均值。',{'x_col':''}),
 ('中位数中心化','Median Centering',19,'x-median(x)','减去样本中位数。',{'x_col':''}),
 ('最大绝对值归一化','Max-abs Normalization',20,'x/max|x|','映射到 [-1,1]。',{'x_col':''}),
 ('稳健 IQR 标准化','Robust IQR Scaling',21,'(x-Q1)/(Q3-Q1)','以四分位距为尺度的稳健缩放。',{'x_col':''}),
 ('总体标准分数','Population Z-score',22,'(x-μ)/σ (ddof=0)','使用总体标准差（ddof=0）的 Z 分数。',{'x_col':''}),
 ('T 分数变换','T-score Transform',23,'50+10(x-μ)/σ','标准分线性映射到均值 50、标准差 10。',{'x_col':''}),
 ('绝对值 Z 分数','Absolute Z-score',24,'|(x-μ)/σ|','Z 分数绝对值，衡量偏离程度。',{'x_col':''}),
 ('对数 Z 分数','Log Z-score',25,'z(ln x)','先取对数再做 Z 分数（x≤0 不适用）。',{'x_col':''}),
 ('概率积分变换（ECDF 中点）','PIT (ECDF Midpoint)',26,'(#{x_i<x}+0.5#{x_i=x})/n','经验 CDF 中点概率积分变换。',{'x_col':''}),
 ('经验生存函数','Empirical Survival Function',27,'#{x_i>x}/n','经验生存函数 1-ECDF。',{'x_col':''}),
 ('指数概率变换','Exponential Probability Transform',28,'-ln(1-F)', '按经验 CDF 做指数分布概率变换。',{'x_col':''}),
 ('威布尔概率变换','Weibull Probability Transform',29,'ln(-ln(1-F))','威布尔概率纸坐标变换。',{'x_col':''}),
 ('Blom 正态得分','Blom Normal Scores',30,'Φ⁻¹((r-0.375)/(n+0.25))','Blom 位置的正态分位得分。',{'x_col':''}),
 ('对数几率变换','Logit Transform',31,'ln(x/(1-x))','比例数据对数几率变换（0<x<1）。',{'x_col':''}),
 ('补对数-对数变换','Complementary Log-log Transform',32,'ln(-ln(1-x))','cloglog 变换（0<x<1）。',{'x_col':''}),
 ('反正弦平方根变换','Arcsine Square-root Transform',33,'asin(√x)','比例数据方差稳定变换（0≤x≤1）。',{'x_col':''}),
 ('费雪 Z 变换','Fisher Z Transform',34,'0.5·ln((1+x)/(1-x))','相关系数费雪 Z 变换（|x|<1）。',{'x_col':''}),
 ('Yeo-Johnson 变换','Yeo-Johnson Transform',35,'分段幂变换(λ)', 'Yeo-Johnson 幂变换族，可处理非正值，λ 可调。',{'x_col':'','lambda':0.0}),
 ('百分位秩（0–100）','Percentile Rank (0-100)',36,'100·rank_avg/n','平均秩换算为 0–100 百分位。',{'x_col':''}),
 ('等宽分箱编码','Equal-width Bin Code',37,'floor((x-min)/(max-min)·bins)', '等宽分箱的箱编号。',{'x_col':'','bins':10}),
 ('等频分箱编码','Equal-frequency Bin Code',38,'floor(rank_frac·bins)', '等频分箱的箱编号。',{'x_col':'','bins':10}),
]
for name, en, k, ex, desc, df in pt:
    st(name, en, 1, '变换值', ex, desc, df, 'stat_point(s, p, %d)' % k)

sq = [
 ('一阶差分','First Difference',0,'x_t-x_{t-1}','一阶差分（首项为 0）。',{'x_col':''}),
 ('二阶差分','Second Difference',1,'Δ²x_t','二阶差分（前两项为 0）。',{'x_col':''}),
 ('百分比变化率','Percentage Change',2,'(x_t-x_{t-1})/|x_{t-1}|','相邻样本百分比变化率。',{'x_col':''}),
 ('对数差分','Log Difference',3,'ln x_t-ln x_{t-1}','对数一阶差分（要求正值）。',{'x_col':''}),
 ('累积和','Cumulative Sum',4,'Σ_{j≤t} x_j','前向累计求和。',{'x_col':''}),
 ('反向累积和','Reverse Cumulative Sum',5,'Σ_{j≥t} x_j','后向累计求和。',{'x_col':''}),
 ('累积乘积（缩放）','Scaled Cumulative Product',6,'Π(x_j/max|x|)','按最大绝对值缩放后的累积乘积。',{'x_col':''}),
 ('三角加权移动平均','Triangular-weighted MA',7,'Σ(j+1)x_{t-w+j}/Σ(j+1)','因果窗口线性递增权重移动平均。',{'x_col':'','window':20}),
 ('汉宁窗加权移动平均','Hann-weighted MA',8,'Σw_j x_{t-w+j}', '汉宁窗权重因果移动平均。',{'x_col':'','window':20}),
]
for name, en, k, ex, desc, df in sq:
    st(name, en, 1, '变换值', ex, desc, df, 'stat_seq(s, p, %d)' % k)

rl = [
 ('滚动中位数','Rolling Median',0,20,'median(window)','滚动窗口样本中位数。'),
 ('滚动极差','Rolling Range',1,20,'max-min','滚动窗口最大值与最小值之差。'),
 ('滚动分位排名','Rolling Percentile Rank',2,30,'rank_pct(x_t|window)','当前样本在窗口内的百分位排名。'),
 ('滚动最小-最大位置','Rolling Min-max Position',3,30,'(x-min)/(max-min)','当前样本在窗口极差中的相对位置。'),
 ('滚动鲁棒 Z 分数','Rolling Robust Z-score',4,30,'(x-med)/(1.4826·MAD)','滚动中位数与 MAD 构造的稳健 Z 分数。'),
 ('滚动截尾均值（10%）','Rolling Trimmed Mean (10%)',5,20,'mean(去两端 10%)','滚动窗口 10% 截尾均值。'),
 ('滚动 Winsor 均值（10%）','Rolling Winsorized Mean (10%)',6,20,'mean(clip(P10,P90))','滚动窗口缩尾（Winsorize）均值。'),
 ('滚动线性加权均值','Rolling Linearly Weighted Mean',7,20,'Σ(j+1)x_j/Σ(j+1)','窗口内线性递增权重均值。'),
 ('滚动最大值','Rolling Maximum',8,20,'max(window)','滚动窗口最大值。'),
 ('滚动最小值','Rolling Minimum',9,20,'min(window)','滚动窗口最小值。'),
 ('滚动 Bowley 偏度','Rolling Bowley Skewness',10,40,'(Q3+Q1-2Q2)/(Q3-Q1)','基于四分位数的稳健偏度。'),
 ('滚动一步预测误差','Rolling One-step Forecast Error',11,30,'x_t-ŷ_t(OLS)', '窗口内线性趋势对当前点的一步预测残差。'),
]
for name, en, k, w, ex, desc in rl:
    st(name, en, 1, '变换值', ex, desc, {'x_col':'','window':w}, 'stat_roll(s, p, %d, %d)' % (k, w))

# ============================ FINANCE (45) ============================
bs_def = {'spot_col':'','vol_col':'','strike':100.0,'rate':0.03,'maturity':1.0}
for name, en, k, outn in [
 ('布莱克-斯科尔斯看涨 Delta','Black-Scholes Call Delta',0,'Delta'),
 ('布莱克-斯科尔斯看跌 Delta','Black-Scholes Put Delta',1,'Delta'),
 ('布莱克-斯科尔斯看涨 Gamma','Black-Scholes Call Gamma',2,'Gamma'),
 ('布莱克-斯科尔斯看涨 Vega（每 1%）','Black-Scholes Call Vega',3,'Vega'),
 ('布莱克-斯科尔斯看涨 Theta（每日）','Black-Scholes Call Theta',4,'Theta'),
 ('布莱克-斯科尔斯看涨 Rho（每 1%）','Black-Scholes Call Rho',5,'Rho'),
 ('布莱克-斯科尔斯看跌 Gamma','Black-Scholes Put Gamma',6,'Gamma'),
 ('布莱克-斯科尔斯看跌 Vega（每 1%）','Black-Scholes Put Vega',7,'Vega'),
 ('布莱克-斯科尔斯看跌 Theta（每日）','Black-Scholes Put Theta',8,'Theta'),
 ('布莱克-斯科尔斯看跌 Rho（每 1%）','Black-Scholes Put Rho',9,'Rho'),
]:
    f(name, en, 2, outn, 'BS 希腊字母', 'Black-Scholes 期权希腊字母（Delta/Gamma/Vega/Theta/Rho），默认第 1/2 输入为标的价与波动率。', dict(bs_def), 'fin_bs_greek(s, p, %d)' % k)

f('看涨期权内在价值','Call Intrinsic Value',1,'内在价值','max(S-K,0)','看涨期权内在价值。',{'spot_col':'','strike':100.0},'fin_intrinsic(s, p, 0)')
f('看涨期权时间价值','Call Time Value',1,'时间价值','C(S,K)-max(S-K,0)','看涨期权理论价超出内在价值的部分（σ=0.2 估算）。',{'spot_col':'','strike':100.0,'rate':0.03,'maturity':1.0},'fin_intrinsic(s, p, 1)')
f('看跌期权内在价值','Put Intrinsic Value',1,'内在价值','max(K-S,0)','看跌期权内在价值。',{'spot_col':'','strike':100.0},'fin_intrinsic(s, p, 2)')
f('隐含波动率（牛顿迭代）','Implied Volatility (Newton)',2,'隐含波动率','BS(C)=observed','由看涨期权价格反解隐含波动率（牛顿法，失败回退二分法），默认输入为标的价与期权价。',{'spot_col':'','price_col':'','strike':100.0,'rate':0.03,'maturity':1.0,'vol0':0.2},'fin_implied_vol(s, p)')
crr_def = {'spot_col':'','vol_col':'','strike':100.0,'rate':0.03,'maturity':1.0,'steps':20}
f('二叉树看涨期权（CRR）','Binomial Call (CRR)',2,'期权价','Cox-Ross-Rubinstein 二叉树','CRR 二叉树欧式看涨期权定价，steps 为步数。',dict(crr_def),'fin_crr(s, p, true)')
f('二叉树看跌期权（CRR）','Binomial Put (CRR)',2,'期权价','Cox-Ross-Rubinstein 二叉树','CRR 二叉树欧式看跌期权定价。',dict(crr_def),'fin_crr(s, p, false)')

f('看涨-看跌平价偏离','Put-call Parity Deviation',3,'平价偏离','C-P-(S-Ke^{-rT})','欧式期权平价关系偏离度，默认输入为看涨价、看跌价、标的价。',{'call_col':'','put_col':'','spot_col':'','strike':100.0,'rate':0.03,'maturity':1.0},'fin_spread(s, p, 0)')
f('备兑看涨策略收益','Covered Call Payoff',2,'策略收益','(S-S0)-max(S-K,0)+c','持有标的 + 卖出看涨到期收益，默认输入为标的价与成本价。',{'spot_col':'','cost_col':'','strike':105.0,'premium_call':3.0},'fin_spread(s, p, 1)')
f('保护性看跌策略收益','Protective Put Payoff',2,'策略收益','(S-S0)+max(K-S,0)-p','持有标的 + 买入看跌到期收益。',{'spot_col':'','cost_col':'','strike':95.0,'premium_put':3.0},'fin_spread(s, p, 2)')
f('跨式策略收益','Long Straddle Payoff',1,'策略收益','|S-K|-c-p','同执行价买入看涨 + 看跌的到期收益。',{'spot_col':'','strike':100.0,'premium_call':5.0,'premium_put':5.0},'fin_spread(s, p, 3)')
f('宽跨式策略收益','Long Strangle Payoff',1,'策略收益','max(S-Kc,0)+max(Kp-S,0)-c-p','不同执行价买入看涨 + 看跌的到期收益。',{'spot_col':'','k_put':95.0,'k_call':105.0,'premium_call':3.0,'premium_put':3.0},'fin_spread(s, p, 4)')
f('蝶式价差收益','Butterfly Spread Payoff',1,'策略收益','max(S-K1,0)-2max(S-K2,0)+max(S-K3,0)-net','看涨蝶式价差组合到期收益。',{'spot_col':'','k1':90.0,'k2':100.0,'k3':110.0,'net':2.0},'fin_spread(s, p, 5)')
f('领口策略收益','Collar Payoff',2,'策略收益','(S-S0)+max(Kp-S,0)-max(S-Kc,0)+net','标的 + 保护性看跌 + 备兑看涨（领口）组合收益。',{'spot_col':'','cost_col':'','k_put':95.0,'k_call':105.0,'net':0.5},'fin_spread(s, p, 6)')
f('牛市看涨价差收益','Bull Call Spread',1,'策略收益','max(S-K1,0)-max(S-K2,0)-net','买入低执行价看涨 + 卖出高执行价看涨。',{'spot_col':'','k1':95.0,'k2':105.0,'net':3.0},'fin_spread(s, p, 7)')
f('熊市看涨价差收益','Bear Call Spread',1,'策略收益','net-(max(S-K1,0)-max(S-K2,0))','卖出低执行价看涨 + 买入高执行价看涨。',{'spot_col':'','k1':95.0,'k2':105.0,'net':3.0},'fin_spread(s, p, 8)')
f('牛市看跌价差收益','Bull Put Spread',1,'策略收益','max(K1-S,0)-max(K2-S,0)-net','卖出高执行价看跌 + 买入低执行价看跌。',{'spot_col':'','k1':100.0,'k2':95.0,'net':2.0},'fin_spread(s, p, 9)')
f('熊市看跌价差收益','Bear Put Spread',1,'策略收益','net-(max(K1-S,0)-max(K2-S,0))','买入高执行价看跌 + 卖出低执行价看跌。',{'spot_col':'','k1':100.0,'k2':95.0,'net':2.0},'fin_spread(s, p, 10)')
f('现金担保看跌收益','Cash-secured Put Payoff',1,'策略收益','premium-max(K-S,0)','卖出看跌期权（现金担保）到期收益。',{'spot_col':'','strike':100.0,'premium_call':5.0},'fin_spread(s, p, 11)')
f('卖空看涨期权收益','Short Call Payoff',1,'策略收益','premium-max(S-K,0)','卖出看涨期权到期收益。',{'spot_col':'','strike':100.0,'premium_call':5.0},'fin_spread(s, p, 12)')

f('可转换债券转换价值','Convertible Bond Conversion Value',1,'转换价值','S×ratio','可转债转换价值 = 股价 × 转换比例。',{'stock_col':'','ratio':10.0},'fin_bond(s, p, 0)')
f('债券应计利息','Accrued Interest',2,'应计利息','face·coupon·days/period_days','固定利率债券应计利息，默认输入为面值与票息率。',{'face_col':'','coupon_col':'','days':90.0,'period_days':180.0},'fin_bond(s, p, 1)')
f('债券到期收益率（二分法）','Yield to Maturity (Bisection)',4,'YTM','Σ CF_t/(1+y)^t = P','由价格、面值、票息率与期数二分求解到期收益率。',{'price_col':'','face_col':'','coupon_col':'','periods_col':''},'fin_bond(s, p, 2)')
f('债券当前收益率','Current Yield',2,'当前收益率','coupon/price','年票息与价格之比，默认输入为价格与年票息。',{'price_col':'','coupon_col':''},'fin_bond(s, p, 3)')
f('基点价值（DV01）','DV01',2,'DV01','duration·price·0.0001','收益率变动 1 个基点的价格变动（久期近似）。',{'duration_col':'','price_col':''},'fin_bond(s, p, 4)')
f('美元久期','Dollar Duration',2,'美元久期','duration·price','久期与价格的乘积。',{'duration_col':'','price_col':''},'fin_bond(s, p, 5)')
f('远期利率','Forward Rate',4,'远期利率','((1+r2)^t2/(1+r1)^t1)^(1/(t2-t1))-1','由两期即期利率推算远期利率，输入 r1,r2,t1,t2。',{'r1_col':'','r2_col':'','t1_col':'','t2_col':''},'fin_bond(s, p, 6)')
f('即期利率（零息 bootstrap）','Spot Rate (Zero-coupon Bootstrap)',3,'即期利率','(F/P)^(1/T)-1','零息债券 bootstrap 得到的 T 年期即期利率。',{'price_col':'','face_col':'','periods_col':''},'fin_bond(s, p, 7)')

f('戈登增长模型（GGM）','Gordon Growth Model',2,'内在价值','D1/(r-g)', '股利折现永续增长模型，默认输入为每股股利与要求回报率。',{'dividend_col':'','rate_col':'','growth':0.03},'fin_ratio(s, p, 0)')
f('股息率','Dividend Yield',2,'股息率','D/P','每股股利与股价之比。',{'dividend_col':'','price_col':''},'fin_ratio(s, p, 1)')
f('市盈率（P/E）','Price-to-Earnings Ratio',2,'市盈率','P/EPS','股价与每股收益之比。',{'price_col':'','eps_col':''},'fin_ratio(s, p, 2)')
f('市净率（P/B）','Price-to-Book Ratio',2,'市净率','P/BVPS','股价与每股净资产之比。',{'price_col':'','book_col':''},'fin_ratio(s, p, 3)')
f('市销率（P/S）','Price-to-Sales Ratio',2,'市销率','P/SPS','股价与每股销售额之比。',{'price_col':'','sales_col':''},'fin_ratio(s, p, 4)')
f('市盈增长比（PEG）','PEG Ratio',2,'PEG','(P/EPS)/g%','市盈率与盈利增长率（百分数）之比。',{'price_col':'','eps_col':'','growth_pct':10.0},'fin_ratio(s, p, 5)')
f('股息支付率','Dividend Payout Ratio',2,'支付率','D/EPS','每股股利与每股收益之比。',{'dividend_col':'','eps_col':''},'fin_ratio(s, p, 6)')
f('净资产收益率（ROE）','Return on Equity',2,'ROE','NI/Equity','净利润与股东权益之比。',{'income_col':'','equity_col':''},'fin_ratio(s, p, 7)')

# ============================ OPT (25) ============================
o('经济生产批量（EPQ）','Economic Production Quantity',4,'生产批量','sqrt(2DS/(H(1-D/P)))','经济生产批量模型，默认输入为年需求、订货成本、持有成本、生产率。',{'demand_col':'','order_cost_col':'','hold_cost_col':'','prod_rate_col':''},'opt_formula(s, p, 0)')
o('允许缺货经济订货批量','EOQ with Planned Shortages',4,'订货批量','sqrt(2DS(H+π)/(Hπ))','允许延期交货的 EOQ 模型，默认输入为需求、订货成本、持有成本、缺货成本。',{'demand_col':'','order_cost_col':'','hold_cost_col':'','shortage_col':''},'opt_formula(s, p, 1)')
o('EOQ 总成本','EOQ Total Cost',4,'总成本','D/Q·S+Q/2·H','给定订货批量 Q 的年订货与持有总成本。',{'demand_col':'','order_cost_col':'','hold_cost_col':'','qty_col':''},'opt_formula(s, p, 2)')
o('再订货点','Reorder Point',3,'再订货点','d·L+SS','再订货点 = 需求率×提前期 + 安全库存。',{'demand_col':'','lead_col':'','safety_col':''},'opt_formula(s, p, 3)')
o('安全库存（服务水平法）','Safety Stock (Service Level)',2,'安全库存','z_α·σ·√L','按服务水平 z 值计算的安全库存，默认输入为需求标准差与提前期。',{'sd_col':'','lead_col':'','service':0.95},'opt_formula(s, p, 4)')
o('安全库存（双变异）','Safety Stock (Double Variability)',4,'安全库存','z·sqrt(Lσ_d²+d²σ_L²)','需求与提前期同时变异时的安全库存，输入 d, σ_d, L, σ_L。',{'demand_col':'','sd_col':'','lead_col':'','sd_lead_col':'','service':0.95},'opt_formula(s, p, 5)')
o('报童临界分位数','Newsvendor Critical Fractile',2,'临界分位数','Cu/(Cu+Co)','报童模型最优服务水平（临界比率），输入为缺货成本与过剩成本。',{'underage_col':'','overage_col':''},'opt_formula(s, p, 6)')
o('营业杠杆系数（DOL）','Degree of Operating Leverage',3,'DOL','(R-VC)/(R-VC-F)','营业杠杆系数，默认输入为收入、变动成本、固定成本。',{'revenue_col':'','vc_col':'','fixed_col':''},'opt_formula(s, p, 7)')
o('财务杠杆系数（DFL）','Degree of Financial Leverage',2,'DFL','EBIT/(EBIT-I)','财务杠杆系数，默认输入为 EBIT 与利息。',{'ebit_col':'','interest_col':''},'opt_formula(s, p, 8)')
o('总杠杆系数（DTL）','Degree of Total Leverage',4,'DTL','DOL×DFL','总杠杆系数 = 营业杠杆 × 财务杠杆。',{'revenue_col':'','vc_col':'','fixed_col':'','interest_col':''},'opt_formula(s, p, 9)')
o('折现投资回收期','Discounted Payback Period',3,'回收期','ln(1/(1-rI/CF))/ln(1+r)','折现现金流投资回收期，默认输入为初始投资、现金流、折现率。',{'initial_col':'','cf_col':'','rate_col':''},'opt_formula(s, p, 10)')
o('等额年值（EAA）','Equivalent Annual Annuity',3,'等额年值','NPV·r/(1-(1+r)^{-n})','等价年金法把 NPV 换算为年均价值。',{'npv_col':'','rate_col':'','periods_col':''},'opt_formula(s, p, 11)')

bench = [
 ('罗森布罗克函数','Rosenbrock Function',0,2,'Σ[100(x_{i+1}-x_i²)²+(1-x_i)²]','Rosenbrock 香蕉谷优化基准函数。'),
 ('拉斯特里金函数','Rastrigin Function',1,1,'10d+Σ(x_i²-10cos(2πx_i))','Rastrigin 多峰优化基准函数。'),
 ('阿克力函数','Ackley Function',2,1,'-20e^{-0.2√(mean x²)}-e^{mean cos(2πx)}+20+e','Ackley 优化基准函数。'),
 ('施韦费尔函数','Schwefel Function',3,1,'418.9829d-Σx_i sin(√|x_i|)','Schwefel 多峰优化基准函数。'),
 ('格里旺克函数','Griewank Function',4,1,'Σx²/4000-Πcos(x_i/√i)+1','Griewank 优化基准函数。'),
 ('列维函数','Levy Function',5,1,'Levy 经典形式','Levy 优化基准函数。'),
 ('希梅尔布劳函数','Himmelblau Function',6,2,'(x²+y-11)²+(x+y²-7)²','Himmelblau 多极小优化基准函数（前两个输入变量）。'),
 ('斯蒂宾斯基-唐函数','Styblinski-Tang Function',7,1,'0.5Σ(x⁴-16x²+5x)','Styblinski-Tang 优化基准函数。'),
 ('米哈拉维奇函数','Michalewicz Function',8,1,'-Σsin(x_i)sin^{20}(i x_i²/π)','Michalewicz 多峰优化基准函数。'),
 ('扎哈罗夫函数','Zakharov Function',9,1,'Σx²+(Σ0.5ix_i)²+(Σ0.5ix_i)⁴','Zakharov 优化基准函数。'),
 ('鲍威尔函数','Powell Function',10,4,'Σ[(x0+10x1)²+5(x2-x3)²+(x1-2x2)⁴+10(x0-x3)⁴]','Powell 奇异优化基准函数（每 4 个变量一组）。'),
 ('埃斯赫尔函数','Easom Function',11,2,'-cos x cos y · e^{-((x-π)²+(y-π)²)}','Easom 优化基准函数（前两个输入变量）。'),
 ('马特亚斯函数','Matyas Function',12,2,'0.26(x²+y²)-0.48xy','Matyas 优化基准函数（前两个输入变量）。'),
]
for name, en, k, mi, ex, desc in bench:
    o(name, en, mi, '函数值', ex, desc, {}, 'opt_bench(s, p, %d)' % k)

# ============================ ML (70) ============================
ml('加权最小二乘回归（WLS）','Weighted Least Squares',2,'预测值','min Σw_i(y_i-x_iβ)²','加权最小二乘回归；weight_col 指定权重列，否则以 1/(1+z₁²) 自适应加权。',{'y_var':'','x_vars':[],'weight_col':'','max_train':3000},'ml_reg_wls(s, p)')
ml('广义最小二乘（GLS）','Generalized Least Squares (AR1)',2,'预测值','Ω^{-1/2}y ~ Ω^{-1/2}Xβ','广义最小二乘：按 AR(1) 协方差对样本白化后回归，rho 为自相关系数。',{'y_var':'','x_vars':[],'rho':0.5,'max_train':3000},'ml_reg_gls(s, p)')
ml('总体最小二乘（TLS）','Total Least Squares',2,'预测值','正交距离最小化','总体最小二乘：同时考虑 X 与 y 的观测误差（单特征闭式解），默认使用第 1 个特征。',{'y_var':'','x_vars':[]},'ml_reg_tls(s, p)')
ml('递推最小二乘（RLS）','Recursive Least Squares',2,'预测值','θ_t=θ_{t-1}+K(y-xᵀθ)','递推最小二乘：逐样本 Sherman–Morrison 更新，forget 为遗忘因子。',{'y_var':'','x_vars':[],'forget':0.98,'max_train':3000},'ml_reg_rls(s, p)')
ml('局部加权线性回归（LWR）','Locally Weighted Regression',2,'预测值','高斯核加权局部 OLS','局部加权线性回归：对每个查询点按高斯核加权拟合线性模型（第 1 个特征），tau 为带宽系数。',{'y_var':'','x_vars':[],'tau':0.5,'ref_size':120},'ml_reg_lwr(s, p)')
ml('B 样条基回归','B-spline Basis Regression',2,'预测值','Σβ·B_j(x) + 岭','三次截断幂样条基回归（每特征 7 个基函数，岭正则）。',{'y_var':'','x_vars':[],'alpha':0.01,'max_train':2500},'reg_basis(s, p, 4, 0.01)')
ml('MARS 分段线性回归','MARS (Hinge Basis)',2,'预测值','Σβ_j·max(0,x-k_j)','MARS 简化：铰链基函数（线性 + 3 个结点）展开后岭回归。',{'y_var':'','x_vars':[],'alpha':0.001,'max_train':2500},'reg_basis(s, p, 5, 0.001)')
ml('广义可加模型（GAM）','Generalized Additive Model',2,'预测值','Σf_j(x_j)','GAM 简化：每个特征用三次多项式 + 铰链基拟合可加项。',{'y_var':'','x_vars':[],'alpha':0.01,'max_train':2500},'reg_basis(s, p, 6, 0.01)')
ml('傅里叶基回归','Fourier Basis Regression',2,'预测值','Σ[a_k sin(kπx)+b_k cos(kπx)]','傅里叶基回归：sin/cos(πx)、sin/cos(2πx) 特征展开后岭回归。',{'y_var':'','x_vars':[],'alpha':0.01,'max_train':2500},'reg_basis(s, p, 2, 0.01)')
ml('ARD 稀疏贝叶斯回归','Automatic Relevance Determination',2,'预测值','arg min + Σα_j w_j²','自动相关性决定：迭代为每个特征估计独立先验精度，产生稀疏解。',{'y_var':'','x_vars':[],'max_iter':8,'max_train':2500},'ml_reg_ard(s, p)')
ml('自适应 Lasso 回归','Adaptive Lasso',2,'预测值','Σα/|w_j|·|w_j|','自适应 Lasso：两阶段加权 L1 坐标下降。',{'y_var':'','x_vars':[],'alpha':0.05,'max_iter':300,'max_train':2500},'ml_reg_adaptive_lasso(s, p)')
ml('最小角回归（LARS）','Least Angle Regression',2,'预测值','前向等角路径','最小角回归：逐步把与残差相关性相等的特征纳入活跃集并重解 OLS。',{'y_var':'','x_vars':[],'max_train':2000},'ml_reg_lars(s, p)')
ml('前向逐步回归','Forward Stepwise Regression',2,'预测值','贪心逐个加入特征','前向逐步回归：每次加入使残差平方和下降最多的特征，最多 n_terms 个。',{'y_var':'','x_vars':[],'n_terms':3,'max_train':2000},'ml_reg_stepwise(s, p, true)')
ml('后向逐步回归','Backward Stepwise Regression',2,'预测值','贪心逐个剔除特征','后向逐步回归：从全特征出发逐个剔除对 RSS 影响最小者，保留 n_terms 个。',{'y_var':'','x_vars':[],'n_terms':2,'max_train':2000},'ml_reg_stepwise(s, p, false)')
ml('GCV 岭回归','GCV Ridge Regression',2,'预测值','argmin GCV(α)','广义交叉验证选择正则强度 α 的岭回归。',{'y_var':'','x_vars':[],'max_train':2500},'ml_reg_gcv(s, p)')
ml('中位数回归（LAD）','Least Absolute Deviations',2,'预测值','min Σ|y-Xβ|','最小绝对偏差回归：IRLS 加权最小二乘迭代。',{'y_var':'','x_vars':[],'max_iter':60,'max_train':2500},'ml_reg_lad(s, p)')
ml('泊松回归（对数连接）','Poisson Regression (Log Link)',2,'预测均值','ln λ = Xβ','泊松回归：IRLS 求解对数连接模型，输出预测均值 λ。',{'y_var':'','x_vars':[],'max_iter':25,'max_train':2500},'ml_reg_poisson(s, p)')
ml('自回归模型 AR(1)','Autoregressive Model AR(1)',1,'拟合值','x_t=c+φx_{t-1}','一阶自回归模型的一步拟合值。',{'x_col':''},'ts_ar(s, p, 1)')
ml('自回归模型 AR(2)','Autoregressive Model AR(2)',1,'拟合值','x_t=c+φ₁x_{t-1}+φ₂x_{t-2}','二阶自回归模型的一步拟合值。',{'x_col':''},'ts_ar(s, p, 2)')
ml('自回归模型 AR(p)','Autoregressive Model AR(p)',1,'拟合值','x_t=c+Σφ_i x_{t-i}','p 阶自回归模型（默认 p=3）的一步拟合值。',{'x_col':'','order':3},'ts_ar(s, p, 3)')
ml('移动平均模型 MA(1)','Moving Average Model MA(1)',1,'拟合值','x_t=μ+ε_t+θε_{t-1}','一阶移动平均模型：网格搜索 θ 最小化残差平方和。',{'x_col':''},'ts_ma1(s, p)')
ml('灰色预测模型 GM(1,1)','Grey Model GM(1,1)',1,'拟合值','x̂⁽⁰⁾(k)=(1-e^{-a})(x⁽⁰⁾(1)-b/a)e^{-a(k-1)}','灰色系统 GM(1,1) 累加建模与还原拟合序列。',{'x_col':''},'ts_gm11(s, p)')
ml('贝叶斯线性回归（共轭先验）','Bayesian Linear Regression',2,'预测值','后验均值=(XᵀX+α/β·I)⁻¹Xᵀy','共轭正态-伽马先验的贝叶斯线性回归后验均值预测，alpha 为先验精度、beta 为噪声精度。',{'y_var':'','x_vars':[],'alpha':1.0,'beta':1.0,'max_train':2500},'ml_reg_bayes(s, p)')
ml('断点回归（RDD）','Regression Discontinuity Design',2,'预测值','y=β0+β1(x-c)+β2(x-c)₊','断点回归：以第 1 个特征中位数为断点，拟合两侧分段线性函数。',{'y_var':'','x_vars':[]},'ml_reg_rdd(s, p)')
ml('保序回归（PAVA）','Isotonic Regression (PAVA)',2,'拟合值','非降约束最小二乘','保序回归：按第 1 个特征排序后用 PAVA 合并违反单调性的块。',{'y_var':'','x_vars':[]},'ml_reg_isotonic(s, p)')

clf_base = {'y_var':'','x_vars':[],'lr':0.1,'epochs':150,'l2':0.001,'seed':42,'max_train':1000}
ml('三次多项式逻辑回归','Cubic Polynomial Logistic',2,'正类概率','三次特征 + 逻辑回归','三次多项式特征展开（含三次项与两两交互）后的二分类逻辑回归。',dict(clf_base),'clf_basis(s, p, 1, 0, 0.1)')
ml('傅里叶特征逻辑回归','Fourier-feature Logistic',2,'正类概率','sin/cos 特征 + 逻辑回归','傅里叶基特征（sin/cos πx、2πx）展开后的逻辑回归。',dict(clf_base),'clf_basis(s, p, 2, 0, 0.1)')
ml('切比雪夫逻辑回归','Chebyshev Logistic',2,'正类概率','T_k(x) 特征 + 逻辑回归','切比雪夫多项式特征逻辑回归，默认 4 阶。',{'y_var':'','x_vars':[],'order':4,'lr':0.1,'epochs':150,'l2':0.001,'seed':42,'max_train':1000},'clf_basis(s, p, 3, 0, 0.1)')
ml('样条逻辑回归','Spline Logistic',2,'正类概率','三次样条基 + 逻辑回归','三次截断幂样条特征逻辑回归。',dict(clf_base),'clf_basis(s, p, 4, 0, 0.1)')
ml('交互项逻辑回归','Interaction Logistic',2,'正类概率','线性项 + 两两交互项 + 逻辑回归','仅含线性项与两两交互项的逻辑回归。',{'y_var':'','x_vars':[],'lr':0.1,'epochs':200,'l2':0.001,'seed':42,'max_train':1200},'clf_basis(s, p, 7, 0, 0.1)')
ml('Adam 逻辑回归','Adam Logistic Regression',2,'正类概率','Adam 优化逻辑回归','逐样本 SGD + Adam 自适应学习率的逻辑回归。',{'y_var':'','x_vars':[],'lr':0.05,'epochs':150,'l2':0.001,'seed':42,'max_train':1200},'clf_basis(s, p, 9, 1, 0.05)')
ml('动量逻辑回归','Momentum Logistic Regression',2,'正类概率','动量 SGD + 逻辑回归','带动量（0.9）的随机梯度逻辑回归。',{'y_var':'','x_vars':[],'lr':0.03,'epochs':150,'l2':0.001,'seed':42,'max_train':1200},'clf_basis(s, p, 9, 2, 0.03)')
ml('牛顿法逻辑回归（IRLS）','Newton Logistic Regression (IRLS)',2,'正类概率','HΔ=g, w←w-Δ','牛顿-拉夫森 / IRLS 逻辑回归（Hessian 加权最小二乘）。',{'y_var':'','x_vars':[],'l2':0.01,'max_train':1500},'clf_basis(s, p, 9, 3, 0.1)')
ml('核逻辑回归（随机傅里叶特征）','Kernel Logistic (RFF)',2,'正类概率','cos(z·w+b) 特征 + 逻辑回归','随机傅里叶特征近似 RBF 核的逻辑回归，features/gamma 可调。',{'y_var':'','x_vars':[],'features':24,'gamma':0.5,'lr':0.1,'epochs':150,'l2':0.001,'seed':42,'max_train':1000},'clf_basis(s, p, 8, 0, 0.1)')
ml('AdaBoost 分类','AdaBoost Classifier',2,'正类概率','Σα_t h_t(x) → σ','AdaBoost：加权决策树桩集成，样本权重指数更新。',{'y_var':'','x_vars':[],'n_estimators':20,'max_train':1200,'seed':42},'clf_adaboost(s, p)')
ml('马氏距离分类','Mahalanobis Classifier',2,'正类概率','d_M²(x,μ₁)-d_M²(x,μ₀)','协方差加权（马氏距离）的线性判别分类，输出 sigmoid 概率。',{'y_var':'','x_vars':[],'max_train':1500},'clf_discriminant(s, p, 0)')
ml('余弦相似度分类','Cosine Centroid Classifier',2,'正类概率','cos(x,μ₁)-cos(x,μ₀)','到两类标准化质心的余弦相似度差经 sigmoid 输出正类概率。',{'y_var':'','x_vars':[],'max_train':1500},'clf_discriminant(s, p, 1)')
ml('伯努利朴素贝叶斯','Bernoulli Naive Bayes',2,'正类概率','x_j>thr 二值化 + 贝叶斯','伯努利朴素贝叶斯：特征按阈值二值化后带 Laplace 平滑计数。',{'y_var':'','x_vars':[],'threshold':0.0,'max_train':1500},'clf_bernoulli_nb(s, p)')
ml('多项式朴素贝叶斯','Multinomial Naive Bayes',2,'正类概率','θ_cj∝Σ_{y=c} x_j + α','多项式朴素贝叶斯（非负特征计数模型）。',{'y_var':'','x_vars':[],'max_train':1500},'clf_multinomial_nb(s, p)')
ml('类别平衡逻辑回归','Class-weighted Logistic',2,'正类概率','类别权重 w_i=n/(2n_c)','按类别频率加权的逻辑回归，缓解类别不平衡。',{'y_var':'','x_vars':[],'lr':0.1,'epochs':200,'l2':0.001,'seed':42,'max_train':1200},'clf_basis(s, p, 9, 4, 0.1)')
ml('收缩线性判别（LDA）','Shrinkage LDA',2,'正类概率','共享协方差 + 对角收缩','收缩 LDA：共享协方差矩阵向对角方向收缩后做判别。',{'y_var':'','x_vars':[],'shrink':0.2,'max_train':1500},'clf_discriminant(s, p, 2)')
ml('正则化二次判别（QDA）','Regularized QDA',2,'正类概率','各类独立协方差 + 正则','正则化 QDA：两类各自估计协方差矩阵并添加对角正则项。',{'y_var':'','x_vars':[],'shrink':0.2,'max_train':1500},'clf_discriminant(s, p, 3)')
ml('随机子空间集成','Random Subspace Ensemble',2,'正类概率','多棵随机特征子集树平均','随机子空间集成：每棵树使用随机特征子集与自举样本。',{'y_var':'','x_vars':[],'n_trees':12,'max_depth':5,'min_samples_leaf':10,'max_features':0.7,'max_thresholds':8,'max_train':800,'seed':42},'clf_random_subspace(s, p)')
ml('软投票集成分类','Soft Voting Classifier',2,'正类概率','mean(P_logit, P_GNB, P_cos)','软投票集成：逻辑回归 + 高斯朴素贝叶斯 + 余弦质心概率平均。',{'y_var':'','x_vars':[],'max_train':1000},'clf_discriminant(s, p, 4)')
ml('Bagging 逻辑回归','Bagging Logistic Regression',2,'正类概率','自举逻辑回归概率平均','Bagging：5 个自举样本训练的逻辑回归成员平均。',{'y_var':'','x_vars':[],'max_train':1000},'clf_discriminant(s, p, 5)')
ml('被动攻击分类（PA）','Passive-Aggressive Classifier',2,'正类概率','τ=loss/(||x||²+1/2C)','被动攻击在线学习：仅在违反间隔时按步长 τ 更新。',{'y_var':'','x_vars':[],'c':1.0,'epochs':100,'seed':42,'max_train':1200},'clf_basis(s, p, 9, 5, 0.1)')
ml('平均感知机','Averaged Perceptron',2,'正类概率','平均权重感知机','平均感知机：训练时累计平均权重，提升泛化稳定性。',{'y_var':'','x_vars':[],'lr':0.05,'epochs':80,'seed':42,'max_train':1200},'clf_basis(s, p, 9, 6, 0.05)')
ml('熵决策树（C4.5）','Entropy Decision Tree (C4.5)',2,'正类概率','信息熵增益划分','C4.5 风格熵决策树：以信息增益选择特征与划分阈值，叶节点输出正类占比。',{'y_var':'','x_vars':[],'max_depth':4,'min_samples_leaf':10,'max_thresholds':16,'max_train':1200},'clf_entropy_tree(s, p)')
ml('二阶梯度提升分类（XGBoost 简化）','Second-order Gradient Boosting (XGBoost-lite)',2,'正类概率','叶值=-G/(H+λ)','二阶梯度提升树：以逻辑损失一阶/二阶梯度构造树并按牛顿步更新叶值。',{'y_var':'','x_vars':[],'n_estimators':25,'learning_rate':0.1,'max_depth':2,'min_samples_leaf':15,'max_thresholds':8,'l2':1.0,'seed':42,'max_train':800},'clf_xgb(s, p)')
ml('OneR 规则分类','OneR Rule Classifier',2,'正类概率','单特征最优阈值规则','OneR：在全部特征/阈值对中选择准确率最高的单条规则。',{'y_var':'','x_vars':[],'max_train':1500},'clf_oner(s, p)')
ml('ZeroR 基线分类','ZeroR Baseline',2,'正类概率','P(y=1)=类别先验','ZeroR 基线：始终输出训练集正类先验概率。',{'y_var':'','x_vars':[]},'clf_zeror(s, p)')
ml('半径近邻分类','Radius Neighbors Classifier',2,'正类概率','半径内邻居正类占比','半径近邻分类：输出标准化特征空间内 radius 邻域中正类占比，无邻居时回退先验。',{'y_var':'','x_vars':[],'radius':1.5,'max_train':500},'clf_radius_nb(s, p)')

ml('LOF 局部离群因子','Local Outlier Factor',2,'LOF 分数','mean(lrd_k)/lrd_k(x)','LOF 局部离群因子：比较样本与邻居的局部可达密度，>1 表示更离群。',{'y_var':'','x_vars':[],'k':5,'ref_size':400},'ml_lof(s, p)')
ml('孤立森林异常分数','Isolation Forest Score',1,'异常分数','2^{-E[h(x)]/c(n)}','孤立森林（二维 1 变量随机切分树）：路径越短异常分数越接近 1。',{'x_col':'','n_trees':20,'sample_size':128,'seed':42},'ml_iforest(s, p)')
ml('DBSCAN 核心距离（k-dist）','DBSCAN Core Distance (k-dist)',2,'k-dist','到第 k 近邻的距离','DBSCAN 的 k-距离：样点到第 k 个最近参考点的欧氏距离。',{'y_var':'','x_vars':[],'k':5,'ref_size':400},'ml_kdist(s, p)')
ml('高斯混合后验概率（GMM 责任度）','Gaussian Mixture Posterior (EM)',1,'后验概率','r_ik=π_k N(x|μ_k,σ_k)/Σ','一维两成分高斯混合模型 EM 拟合，输出属于均值较大成分的后验概率。',{'x_col':'','max_iter':50},'ml_gmm_resp(s, p)')
ml('密度峰值局部密度（DPC）','Density Peaks Local Density',1,'局部密度','ρ_i=mean_j exp(-d_ij²/2σ²)','密度峰值聚类（DPC）的局部密度估计，σ 为核宽系数。',{'x_col':'','sigma':0.5,'ref_size':400},'ml_dpc(s, p)')
ml('主成分得分（PCA 投影）','PCA Projection Score',1,'第一主成分得分','z·v₁','PCA 将标准化特征投影到第一主成分方向。',{'y_var':'','x_vars':[],'n_components':1},'ml_proj(s, p, 0)')
ml('PCA 重构误差','PCA Reconstruction Error',2,'重构误差','||z-Σ_{c≤k}(z·v_c)v_c||','用前 k 个主成分重构样本的残差范数，常作异常分数。',{'y_var':'','x_vars':[],'n_components':1},'ml_proj(s, p, 1)')
ml('马氏距离异常分数','Mahalanobis Anomaly Score',2,'马氏距离','sqrt((x-μ)ᵀΣ⁻¹(x-μ))','样本到总体均值的马氏距离（协方差逆加权），作为多元异常分数。',{'y_var':'','x_vars':[]},'ml_maha(s, p)')
ml('kNN 距离异常分数','kNN Distance Anomaly Score',2,'kNN 平均距离','mean(到 k 近邻的欧氏距离)','到 k 个最近参考点平均距离作为离群分数。',{'y_var':'','x_vars':[],'k':5,'ref_size':300},'ml_knn_dist(s, p)')
ml('核密度估计密度（KDE）','Kernel Density Estimation',1,'概率密度','1/(nh)Σφ((x-x_i)/h)','一维高斯核密度估计（Silverman 带宽 × bw 系数）。',{'x_col':'','bw':1.0,'ref_size':600},'ml_kde(s, p)')
ml('Fisher 判别投影得分','Fisher Discriminant Projection',2,'判别得分','wᵀz, w=Σ_w⁻¹(μ₁-μ₀)','Fisher LDA 方向投影得分（有监督降维）。',{'y_var':'','x_vars':[]},'ml_proj(s, p, 2)')
ml('PLS 潜变量得分','PLS Latent Score',2,'潜变量得分','t=Xw, w∝Xᵀy','偏最小二乘第一潜变量得分。',{'y_var':'','x_vars':[]},'ml_proj(s, p, 3)')
ml('随机投影（Johnson–Lindenstrauss）','Random Projection',2,'投影得分','z·w, w_j~N(0,1/d)','随机高斯方向投影到一维的降维得分。',{'y_var':'','x_vars':[],'seed':42},'ml_proj(s, p, 4)')
ml('半径近邻回归','Radius Neighbors Regressor',2,'预测值','邻域内 y 的均值','半径近邻回归：标准化空间半径 radius 内参考样本目标值均值。',{'y_var':'','x_vars':[],'radius':1.5,'max_train':500},'ml_radius_reg(s, p)')
ml('KNN 中位数回归（L1-KNN）','KNN Median Regression',2,'预测值','median(k 近邻 y)','K 近邻中位数回归：用 k 个最近邻目标值的中位数预测，抗异常值。',{'y_var':'','x_vars':[],'k':5,'ref_size':500},'ml_knn_median(s, p)')
ml('分位数回归森林（QRF）','Quantile Regression Forest',2,'预测值','quantile_τ({T_b(x)})','分位数回归森林：随机森林各树预测的条件分布 τ 分位数。',{'y_var':'','x_vars':[],'n_trees':16,'tau':0.5,'max_depth':4,'min_samples_leaf':8,'max_thresholds':8,'seed':42,'max_train':600},'ml_qrf(s, p)')
ml('核岭分类（RFF + 岭回归）','Kernel Ridge Classifier (RFF)',2,'正类概率','σ(4(s-0.5))','随机傅里叶特征 + 岭回归拟合 0/1 标签并映射为正类概率。',{'y_var':'','x_vars':[],'features':24,'gamma':0.5,'alpha':0.01,'seed':42,'max_train':1000},'ml_rff_ridge_clf(s, p)')
ml('多项式核岭分类','Polynomial Ridge Classifier',2,'正类概率','σ(4(s-0.5)), s=poly2 岭回归','二次多项式特征展开 + 岭回归拟合 0/1 标签的分类器。',{'y_var':'','x_vars':[],'alpha':0.5,'seed':42,'max_train':1200},'ml_poly_ridge_clf(s, p)')

# ============================ NN (30) ============================
mlp_def = {'y_var':'','x_vars':[],'hidden':12,'lr':0.05,'epochs':120,'l2':0.0001,'seed':42,'max_train':800}
nn('Sigmoid 多层感知机','Sigmoid MLP',2,'预测值','σ(Σw·σ(Σv·x+b))','隐藏层 Sigmoid + 线性输出层的单隐层神经网络（逐样本 SGD）。',dict(mlp_def),'nn_mlp(s, p, 2, 1, false)')
nn('Softplus 多层感知机','Softplus MLP',2,'预测值','softplus 隐层 + 线性输出','Softplus 激活的单隐层神经网络。',dict(mlp_def),'nn_mlp(s, p, 3, 1, false)')
nn('Swish 多层感知机','Swish MLP',2,'预测值','x·σ(x) 隐层','Swish 激活的单隐层神经网络。',dict(mlp_def),'nn_mlp(s, p, 4, 1, false)')
nn('GELU 多层感知机','GELU MLP',2,'预测值','x·σ(1.702x) 隐层','GELU（Sigmoid 近似）激活的单隐层神经网络。',dict(mlp_def),'nn_mlp(s, p, 5, 1, false)')
nn('ELU 多层感知机','ELU MLP',2,'预测值','ELU 隐层','ELU 激活的单隐层神经网络。',dict(mlp_def),'nn_mlp(s, p, 6, 1, false)')
nn('Leaky ReLU 多层感知机','Leaky ReLU MLP',2,'预测值','max(0.01x,x) 隐层','Leaky ReLU 激活的单隐层神经网络。',dict(mlp_def),'nn_mlp(s, p, 9, 1, false)')
nn('Softsign 多层感知机','Softsign MLP',2,'预测值','x/(1+|x|) 隐层','Softsign 激活的单隐层神经网络。',dict(mlp_def),'nn_mlp(s, p, 7, 1, false)')
nn('正弦激活网络（SIREN）','Sinusoidal Network (SIREN)',2,'预测值','sin(Wx+b) 隐层','正弦激活神经网络（SIREN 简化）：隐层 sin 激活 + 线性输出。',dict(mlp_def),'nn_mlp(s, p, 8, 1, false)')
nn2 = {'y_var':'','x_vars':[],'hidden':12,'lr':0.05,'epochs':130,'l2':0.0001,'seed':42,'max_train':800}
nn('双隐层 ReLU 网络','Two-hidden-layer ReLU Network',2,'预测值','ReLU→ReLU→线性','两个 ReLU 隐藏层的前馈神经网络。',dict(nn2),'nn_mlp(s, p, 1, 2, false)')
nn('双隐层 Swish 网络','Two-hidden-layer Swish Network',2,'预测值','Swish→Swish→线性','两个 Swish 隐藏层的前馈神经网络。',dict(nn2),'nn_mlp(s, p, 4, 2, false)')
nn('双隐层 Sigmoid 网络','Two-hidden-layer Sigmoid Network',2,'预测值','Sigmoid→Sigmoid→线性','两个 Sigmoid 隐藏层的前馈神经网络。',dict(nn2),'nn_mlp(s, p, 2, 2, false)')
nnp_def = {'y_var':'','x_vars':[],'hidden':12,'lr':0.15,'epochs':150,'l2':0.0001,'seed':42,'max_train':800}
nn('Sigmoid 网络分类（概率）','Sigmoid Network Classifier',2,'正类概率','σ(Σw·σ(Σv·x+b))','隐藏层 Sigmoid + 输出 Sigmoid 的二分类神经网络。',dict(nnp_def),'nn_mlp(s, p, 2, 1, true)')
nn('Swish 网络分类（概率）','Swish Network Classifier',2,'正类概率','σ(Σw·swish(Σv·x+b))','隐藏层 Swish + 输出 Sigmoid 的二分类神经网络。',dict(nnp_def),'nn_mlp(s, p, 4, 1, true)')

nn('多二次 RBF 网络（MQ）','Multiquadric RBF Network',2,'预测值','φ(r)=√(r²+c²)','多二次径向基函数网络：高斯核求解后线性组合（核岭）。',{'y_var':'','x_vars':[],'alpha':0.01,'c':1.0,'max_train':100,'seed':42},'kridge(s, p, 0)')
nn('逆多二次 RBF 网络（IMQ）','Inverse Multiquadric RBF Network',2,'预测值','φ(r)=1/√(r²+c²)','逆多二次径向基函数网络。',{'y_var':'','x_vars':[],'alpha':0.01,'c':1.0,'max_train':100,'seed':42},'kridge(s, p, 1)')
nn('薄板样条 RBF 网络（TPS）','Thin-plate Spline RBF Network',2,'预测值','φ(r)=½r²ln r','薄板样条径向基函数网络。',{'y_var':'','x_vars':[],'alpha':0.001,'max_train':100,'seed':42},'kridge(s, p, 2)')
nn('小波核岭网络（Morlet 核）','Morlet Wavelet Kernel Ridge',2,'预测值','K=cos(5r/s)e^{-r²/2s²}','Morlet 小波核岭回归，gamma 控制小波核尺度（s=1/gamma）。',{'y_var':'','x_vars':[],'alpha':0.01,'gamma':1.0,'max_train':100,'seed':42},'kridge(s, p, 3)')
nn('Sigmoid 核岭回归','Sigmoid Kernel Ridge',2,'预测值','K=tanh(γx·y+c)','Sigmoid（双曲正切）核岭回归。',{'y_var':'','x_vars':[],'alpha':0.01,'gamma':0.5,'c':1.0,'max_train':100,'seed':42},'kridge(s, p, 4)')
nn('多项式核岭回归','Polynomial Kernel Ridge',2,'预测值','K=(γx·y+c)^d','多项式核岭回归，degree 为核阶数。',{'y_var':'','x_vars':[],'alpha':0.01,'gamma':0.5,'c':1.0,'degree':2,'max_train':100,'seed':42},'kridge(s, p, 5)')
nn('拉普拉斯核岭回归','Laplacian Kernel Ridge',2,'预测值','K=e^{-||x-y||₁/γ}','拉普拉斯（指数 L1）核岭回归。',{'y_var':'','x_vars':[],'alpha':0.01,'gamma':1.0,'max_train':100,'seed':42},'kridge(s, p, 6)')
nn('余弦核岭回归','Cosine Kernel Ridge',2,'预测值','K=x·y/(||x||·||y||)','余弦相似度核岭回归。',{'y_var':'','x_vars':[],'alpha':0.01,'max_train':100,'seed':42},'kridge(s, p, 7)')
nn('柯西核岭回归','Cauchy Kernel Ridge',2,'预测值','K=1/(1+γr²)','柯西（有理二次）核岭回归。',{'y_var':'','x_vars':[],'alpha':0.01,'gamma':1.0,'max_train':100,'seed':42},'kridge(s, p, 8)')
nn('神经网络委员会（Committee）','Neural Network Committee',2,'预测值','mean(ŷ_1..ŷ_m)','神经网络委员会：多个不同初始化种子的 MLP 预测平均。',{'y_var':'','x_vars':[],'members':5,'hidden':10,'lr':0.05,'epochs':100,'l2':0.0001,'seed':42,'max_train':600},'nn_committee(s, p)')
nn('Hopfield 能量函数（Hebbian）','Hopfield Energy (Hebbian)',2,'能量','E=-½xᵀWx, W=XXᵀ/n','连续 Hopfield 网络能量函数，权重由样本 Hebbian 外积构造。',{},'nn_hopfield(s, p)')
nn('漏积分点火（LIF 发放率）','Leaky Integrate-and-Fire Rate',1,'发放率 Hz','[t_ref+τln(RI/(RI-V_th))]⁻¹','漏积分点火神经元稳态发放率，默认输入为电流。',{'x_col':''},'nn_lif_rate(s, p)')
nn('Izhikevich 脉冲计数','Izhikevich Spiking Count',1,'脉冲数','dv=0.04v²+5v+140-u+I','Izhikevich 神经元模型 60 ms 内发放脉冲数（输入限幅电流）。',{'x_col':''},'nn_spiking(s, p, 0)')
nn('FitzHugh-Nagumo 发放计数','FitzHugh-Nagumo Spikes',1,'脉冲数','dv=v-v³/3-w+I, dw=(v+a-bw)/τ','FitzHugh-Nagumo 可兴奋膜模型发放脉冲计数。',{'x_col':''},'nn_spiking(s, p, 1)')
nn('Hindmarsh-Rose 发放计数','Hindmarsh-Rose Spikes',1,'脉冲数','HR 快慢簇放电系统','Hindmarsh-Rose 簇放电神经元模型发放计数（输入为外部电流）。',{'x_col':''},'nn_spiking(s, p, 2)')
nn('二次积分点火（QIF 发放率）','Quadratic Integrate-and-Fire Rate',1,'发放率','√(2(I-I_c))','二次积分点火神经元稳态发放率（I_c=1）。',{'x_col':''},'nn_spiking(s, p, 3)')
nn('离散积分点火（IF 脉冲计数）','Discrete Integrate-and-Fire Count',1,'脉冲数','v←v+0.1I; v≥1 发放','离散时间积分点火模型 40 步内脉冲计数。',{'x_col':''},'nn_spiking(s, p, 4)')

# ============================ CLASSIC (10) ============================
c('VIKOR 折衷排序','VIKOR Compromise Ranking',1,'折衷值 Q','Q=v(S-S*)/(S⁺-S*)+(1-v)(R-R*)/(R⁺-R*)','VIKOR 多准则折衷排序：输出折衷值 Q（越小越优），v 为决策偏好。',{'criteria_cols':[],'weights':[],'cost_cols':[],'v':0.5},'eva_vikor(s, p, 2)')
c('灰色关联分析（GRA）','Grey Relational Analysis',1,'关联度','ξ_i=mean_j (Δmin+ρΔmax)/(Δ_ij+ρΔmax)','灰色关联分析：与理想序列的加权平均关联系数（ρ=0.5）。',{'criteria_cols':[],'weights':[],'cost_cols':[]},'eva_vikor(s, p, 0)')
c('模糊综合评价（加权平均型）','Fuzzy Comprehensive Evaluation',1,'综合得分','B=W·R (M(·,+) 算子)','模糊综合评价：指标经极差隶属度变换后按权重加权平均。',{'criteria_cols':[],'weights':[],'cost_cols':[]},'eva_vikor(s, p, 1)')
c('灰色关联-TOPSIS 组合评价','Grey-TOPSIS Combined Evaluation',1,'组合贴近度','0.5·GRA + 0.5·C','灰色关联度与 TOPSIS 贴近度等权组合的综合评价。',{'criteria_cols':[],'weights':[],'cost_cols':[]},'eva_vikor(s, p, 3)')
c('主成分综合评价（方差加权）','PCA Comprehensive Evaluation',1,'综合得分','Σ(λ_c/Σλ)·t_c','主成分综合评价：以前 3 个主成分按方差贡献率加权求综合得分。',{'criteria_cols':[]},'eva_vikor(s, p, 4)')
c('兰伯特 W 函数（Halley 迭代）','Lambert W Function',1,'W(x)','w·e^w=x','Lambert W 主分支 Halley 迭代求解（x≥-1/e）。',{'x_col':''},'num_lambert_w(s, p)')
c('贝塞尔函数 J₀（级数展开）','Bessel Function J₀',1,'J₀(x)','Σ(-1)^k(x/2)^{2k}/(k!)²','第一类零阶贝塞尔函数：小参数级数展开、大参数渐近式。',{'x_col':''},'num_bessel_j0(s, p)')
c('贝塔函数 B(a,b)','Beta Function B(a,b)',2,'B(a,b)','Γ(a)Γ(b)/Γ(a+b)','贝塔函数（对数伽马计算），输入 a、b 须为正。',{'a_col':'','b_col':''},'num_beta(s, p)')
c('斐波那契数（迭代）','Fibonacci Number',1,'F_n','F_n=F_{n-1}+F_{n-2}','斐波那契数列迭代求值（n 取整并限制在 0–92，避免 u64 溢出）。',{'x_col':''},'num_fib(s, p)')
c('最大公约数（欧几里得）','Greatest Common Divisor',2,'gcd(a,b)','gcd(a,b)=gcd(b,a mod b)','欧几里得算法求两整数最大公约数（取绝对值四舍五入）。',{'a_col':'','b_col':''},'num_gcd(s, p)')

assert len(A) == 300, len(A)
names = [a['name'] for a in A]
assert len(set(names)) == 300, [n for n in names if names.count(n) > 1]
groups = {}
for a in A:
    groups[a['group']] = groups.get(a['group'], 0) + 1
print('groups', groups)

# ---- write dispatch ----
def rust_str(x):
    return json.dumps(x, ensure_ascii=False)

arms = []
for a in A:
    arms.append('        %s => %s,' % (rust_str(a['name']), a['arm']))
dispatch = '// GENERATED by tools/gen_ext3.py — do not edit by hand.\nfn dispatch(name: &str, p: &Value, s: &Samples) -> AppResult<AlgoOut> {\n    match name {\n' + '\n'.join(arms) + '\n        _ => Err(AppError::algo(format!("未知算法：{}", name))),\n    }\n}\n'
io.open('src/algo_ext3_dispatch.rs', 'w', encoding='utf-8', newline='\n').write(dispatch)

# ---- metadata entries ----
def esc(sv):
    return sv.replace('\\', '\\\\').replace('"', '\\"')
meta_lines = ['    // <<EXT3_ALGOS>>']
for a in A:
    dj = json.dumps(a['defaults'], ensure_ascii=False, separators=(',', ':'))
    meta_lines.append(
        '    AlgoDef { name: "%s", name_en: "%s", group: "%s", icon: "%s", min_inputs: %d, output_roles: &["%s"], example: "%s", desc: "%s", defaults: r#"%s"# },'
        % (esc(a['name']), esc(a['en']), a['group'], a['icon'], a['minin'], esc(a['out']), esc(a['example']), esc(a['desc']), dj))
block = '\n'.join(meta_lines)

p = 'src/algo_meta.rs'
src = io.open(p, encoding='utf-8').read()
src = src.replace('//! Metadata for the 159 built-in algorithms', '//! Metadata for the 459 built-in algorithms')
src = src.replace('pub static ALGOS: [AlgoDef; 159] = [', 'pub static ALGOS: [AlgoDef; 459] = [')
marker = '    // <<EXT3_ALGOS>>'
if marker in src:
    st_i = src.index(marker)
    en_i = src.index('\n];\n\nconst FLOAT_KEYS', st_i)
    src = src[:st_i] + block + src[en_i:]
else:
    en_i = src.index('\n];\n\nconst FLOAT_KEYS')
    src = src[:en_i] + '\n' + block + src[en_i:]

# float keys additions
old_fk_start = src.index('const FLOAT_KEYS: [&str; 48] = [')
old_fk_end = src.index('];', old_fk_start) + 2
old_fk = src[old_fk_start:old_fk_end]
existing = [x.strip().strip('"') for x in old_fk[old_fk.index('[')+1:old_fk.rindex(']')].split(',')]
new_floats = ['vol0','premium_call','premium_put','k_put','k_call','k1','k2','k3','net','ratio','growth','growth_pct',
              'rho','q','r','shift','clip','bw','noise_ratio','forget','service','damping','v','cost','radius']
for k in new_floats:
    if k not in existing:
        existing.append(k)
lines = []
row = []
for k in existing:
    row.append('"%s"' % k)
    if len(row) == 10:
        lines.append('    ' + ', '.join(row) + ',')
        row = []
if row:
    lines.append('    ' + ', '.join(row) + ',')
new_fk = 'const FLOAT_KEYS: [&str; %d] = [\n%s\n];' % (len(existing), '\n'.join(lines))
src = src[:old_fk_start] + new_fk + src[old_fk_end:]

# group label additions
old_gl = '''        (\"classic\", true) => \"综合评价与数值\",
        (\"classic\", false) => \"Evaluation & Numerics\",
        (_, true) => \"其他\",'''
new_gl = '''        (\"classic\", true) => \"综合评价与数值\",
        (\"classic\", false) => \"Evaluation & Numerics\",
        (\"signal3\", true) => \"信号处理\",
        (\"signal3\", false) => \"Signal Processing\",
        (\"stats3\", true) => \"统计变换\",
        (\"stats3\", false) => \"Statistical Transforms\",
        (\"fin3\", true) => \"金融与财务\",
        (\"fin3\", false) => \"Finance & Valuation\",
        (\"opt3\", true) => \"优化与基准\",
        (\"opt3\", false) => \"Optimization & Benchmarks\",
        (\"ml3\", true) => \"机器学习\",
        (\"ml3\", false) => \"Machine Learning\",
        (\"nn3\", true) => \"神经网络\",
        (\"nn3\", false) => \"Neural Networks\",
        (\"cls3\", true) => \"评价与数值\",
        (\"cls3\", false) => \"Evaluation & Numerics\",
        (_, true) => \"其他\",'''
if 'signal3' not in src:
    assert old_gl in src
    src = src.replace(old_gl, new_gl)

# counts in check_consistency & tests
src = src.replace('/// Self-check: 159 entries, unique names, defaults keys == params keys, basic ≤ 6.', '/// Self-check: 459 entries, unique names, defaults keys == params keys, basic ≤ 6.')
src = src.replace('    if list.len() != 159 {', '    if list.len() != 459 {')
src = src.replace('        assert_eq!(algo_names().len(), 159);', '        assert_eq!(algo_names().len(), 459);')
old_cnt = '''        assert_eq!(list.iter().filter(|m| m.group == "common").count(), 15);
        assert_eq!(list.iter().filter(|m| m.group == "finance").count(), 25);
        assert_eq!(list.iter().filter(|m| m.group == "opt").count(), 4);
        assert_eq!(list.iter().filter(|m| m.group == "ml").count(), 48);
        assert_eq!(list.iter().filter(|m| m.group == "nn").count(), 25);
        assert_eq!(list.iter().filter(|m| m.group == "signal").count(), 16);
        assert_eq!(list.iter().filter(|m| m.group == "stats").count(), 16);
        assert_eq!(list.iter().filter(|m| m.group == "classic").count(), 10);
        assert_eq!(list.len(), 159);'''
new_cnt = '''        assert_eq!(list.iter().filter(|m| m.group == "common").count(), 15);
        assert_eq!(list.iter().filter(|m| m.group == "finance").count(), 70);
        assert_eq!(list.iter().filter(|m| m.group == "opt").count(), 29);
        assert_eq!(list.iter().filter(|m| m.group == "ml").count(), 118);
        assert_eq!(list.iter().filter(|m| m.group == "nn").count(), 55);
        assert_eq!(list.iter().filter(|m| m.group == "signal").count(), 76);
        assert_eq!(list.iter().filter(|m| m.group == "stats").count(), 76);
        assert_eq!(list.iter().filter(|m| m.group == "classic").count(), 20);
        assert_eq!(list.len(), 459);'''
if old_cnt in src:
    src = src.replace(old_cnt, new_cnt)
io.open(p, 'w', encoding='utf-8', newline='\n').write(src)
print('meta + dispatch written; total', len(A))
